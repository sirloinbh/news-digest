import type { Db } from '../routes/shared.js';
import { saveCheck } from '../security-alerts/checks.js';
import { HttpError } from '../standard/http.js';
import { type JobLog, type JobQueue, NonRetryable } from '../standard/jobs.js';
import type { GithubReader, OsvClient, OsvPackage } from './clients.js';
import { type LockedPackage, parseLockfile } from './lockfile.js';
import { type Finding, listIdsWithoutDetails, saveFindings, saveVuln } from './store.js';

/** The repos whose lockfiles are checked: every app and shared service with an npm lockfile. Override with SECURITY_REPOS. */
const DEFAULT_REPOS = [
  'sirloinbh/workout-memo',
  'sirloinbh/study-log',
  'sirloinbh/health-log',
  'sirloinbh/life-journal',
  'sirloinbh/money-ledger',
  'sirloinbh/cert-manager',
  'sirloinbh/plan-routine',
  'sirloinbh/dev-career-portfolio',
  'sirloinbh/mock-trading',
  'sirloinbh/news-digest',
  'sirloinbh/design-system',
  'sirloinbh/shared-auth',
  'sirloinbh/shared-ai',
] as const;

/** How many new vulnerability ids get their details fetched in one run; the rest wait for the next run. */
const DETAILS_PER_RUN = 60;

/** `SECURITY_REPOS` is a comma-separated list of `owner/repo`; anything else is ignored. */
export function reposFromEnv(value: string | undefined): string[] {
  const listed = (value ?? '')
    .split(',')
    .map((repo) => repo.trim())
    .filter((repo) => /^[\w.-]+\/[\w.-]+$/.test(repo));
  return listed.length > 0 ? listed : [...DEFAULT_REPOS];
}

const final = (error: unknown) =>
  error instanceof HttpError &&
  error.status >= 400 &&
  error.status < 500 &&
  ![408, 429].includes(error.status);

/**
 * The daily dependency check (#22): read each repo's lockfile through GitHub, ask OSV.dev which of the installed
 * versions are vulnerable, and store the findings. A repo that cannot be read is skipped and keeps its old findings; if
 * no repo can be read the job fails (ending at once on a 4xx such as a bad token). Without the GitHub token (a user
 * step) the run does nothing and says so in the log.
 */
export function dependencyQueue(
  db: Db,
  github: GithubReader | undefined,
  osv: OsvClient,
  repos: readonly string[],
  log: JobLog,
): JobQueue {
  return {
    name: 'security-dependencies',
    policy: 'singleton',
    schedule: '10 6 * * *',
    expireInSeconds: 600,
    async handler() {
      if (!github) {
        log({ event: 'deps_skipped', reason: 'GITHUB_SECURITY_TOKEN is not set' });
        return { skipped: 'no token' };
      }
      const startedAt = new Date();
      const locked = new Map<string, LockedPackage[]>();
      const unread: string[] = [];
      let lastError: unknown;
      for (const repo of repos) {
        try {
          const text = await github.readLockfile(repo);
          if (text === null) {
            log({ event: 'deps_no_lockfile', repo });
            continue;
          }
          locked.set(repo, parseLockfile(text));
        } catch (error) {
          lastError = error;
          unread.push(repo);
          log({
            level: 'error',
            event: 'deps_repo_failed',
            repo,
            message: (error instanceof Error ? error.message : String(error)).slice(0, 200),
          });
        }
      }
      if (locked.size === 0 && lastError !== undefined) {
        const message = lastError instanceof Error ? lastError.message : String(lastError);
        throw final(lastError) ? new NonRetryable(message) : lastError;
      }

      const unique = new Map<string, OsvPackage>();
      for (const packages of locked.values())
        for (const p of packages)
          unique.set(`${p.name}@${p.version}`, { name: p.name, version: p.version });
      const vulnerable = await osv.queryBatch([...unique.values()]);

      const findings: Finding[] = [];
      for (const [repo, packages] of locked) {
        for (const p of packages) {
          for (const osvId of vulnerable.get(`${p.name}@${p.version}`) ?? [])
            findings.push({ repo, package: p.name, version: p.version, dev: p.dev, osvId });
        }
      }
      const saved = await saveFindings(db, findings, [...locked.keys()], startedAt);

      let details = 0;
      for (const id of await listIdsWithoutDetails(db, DETAILS_PER_RUN)) {
        try {
          await saveVuln(db, await osv.getVuln(id));
          details++;
        } catch (error) {
          log({
            level: 'error',
            event: 'deps_detail_failed',
            osvId: id,
            message: (error instanceof Error ? error.message : String(error)).slice(0, 200),
          });
        }
      }
      await saveCheck(db, 'dependencies', unread);
      log({
        event: 'deps_done',
        repos: locked.size,
        packages: unique.size,
        findings: findings.length,
        ...saved,
        details,
      });
      return {
        repos: locked.size,
        packages: unique.size,
        findings: findings.length,
        ...saved,
        details,
      };
    },
  };
}
