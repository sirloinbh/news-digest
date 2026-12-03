import type { Db } from '../routes/shared.js';
import { HttpError } from '../standard/http.js';
import { type JobLog, type JobQueue, NonRetryable } from '../standard/jobs.js';
import type { AlertKind, AlertReader, RepoAlert } from './github.js';
import { saveAlerts, saveTrend } from './store.js';

const final = (error: unknown) =>
  error instanceof HttpError &&
  error.status >= 400 &&
  error.status < 500 &&
  ![408, 429].includes(error.status);

/**
 * The daily alert collector (#24): read the open Dependabot, code scanning, secret scanning and type/security issue
 * lists of each repo. A repo that cannot be read keeps its alerts; if none can be read the job fails (ending at once on
 * a 4xx such as a bad token). Without the GitHub token (card #23) the run does nothing and says so in the log.
 */
export function alertQueue(
  db: Db,
  reader: AlertReader | undefined,
  repos: readonly string[],
  log: JobLog,
): JobQueue {
  return {
    name: 'security-alerts',
    policy: 'singleton',
    schedule: '40 6 * * *',
    expireInSeconds: 600,
    async handler() {
      if (!reader) {
        log({ event: 'alerts_skipped', reason: 'GITHUB_SECURITY_TOKEN is not set' });
        return { skipped: 'no token' };
      }
      const startedAt = new Date();
      const alerts: RepoAlert[] = [];
      const readKinds = new Map<string, AlertKind[]>();
      let lastError: unknown;
      for (const repo of repos) {
        try {
          const result = await reader.readAlerts(repo);
          alerts.push(...result.alerts);
          readKinds.set(repo, result.read);
        } catch (error) {
          lastError = error;
          log({
            level: 'error',
            event: 'alerts_repo_failed',
            repo,
            message: (error instanceof Error ? error.message : String(error)).slice(0, 200),
          });
        }
      }
      if (readKinds.size === 0 && lastError !== undefined) {
        const message = lastError instanceof Error ? lastError.message : String(lastError);
        throw final(lastError) ? new NonRetryable(message) : lastError;
      }
      const saved = await saveAlerts(db, alerts, readKinds, startedAt);
      await saveTrend(db);
      log({ event: 'alerts_done', repos: readKinds.size, alerts: alerts.length, ...saved });
      return { repos: readKinds.size, alerts: alerts.length, ...saved };
    },
  };
}
