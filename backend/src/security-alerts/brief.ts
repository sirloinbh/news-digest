import { createHash } from 'node:crypto';

import { type AskAi, JobOff, LimitReached, SummaryFailed } from '../ai/shared-ai.js';
import type { Db } from '../routes/shared.js';
import type { Severity } from '../security-feeds/types.js';
import type { JobLog, JobQueue } from '../standard/jobs.js';
import { chooseFix } from './fix-version.js';

// The private security brief (#200): which open findings matter, how urgent each one is, and what to upgrade first. The
// model and the monthly dollar cap belong to the job in shared-ai (service-jobs.ts there), and its AI_JOBS_OFF turns the
// job off. The text is stored and shown behind the sign-in only: never in a push, a log line, an issue or an AI tool.

const BRIEF_JOB = 'news-digest-security-brief';
/** 07:10 Asia/Seoul, after the dependency check (06:10) and the alert collector (06:40). */
const BRIEF_CRON = '10 7 * * *';
/** shared-ai waits up to 8 minutes for Claude. */
const TIMEOUT_MS = 510_000;
/** The most severe findings that are sent; the prompt names the number of the others. */
const MAX_LINES = 150;
const MAX_LINE = 330;

export type SecurityBrief = { day: string; text: string; createdAt: string };

const RANK: Record<Severity, number> = { critical: 0, high: 1, medium: 2, low: 3, unknown: 4 };
const short = (repo: string) => repo.slice(repo.indexOf('/') + 1);
const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();

/**
 * One line for each open finding, the most urgent first. A package with the same vulnerability in several repos is one
 * line. An alert has its kind, severity and title; its place in the code and its link stay here, and for a leaked secret
 * the title is only the type of the secret.
 */
async function findingLines(db: Db): Promise<string[]> {
  const deps = await db.query<{
    package: string;
    version: string;
    osv_id: string;
    repos: string[];
    dev: boolean;
    severity: Severity | null;
    cve_id: string | null;
    summary: string | null;
    exploited: boolean;
    fixes: { name: string; fixed: string }[] | null;
  }>(
    `SELECT f.package, f.version, f.osv_id, array_agg(DISTINCT f.repo ORDER BY f.repo) AS repos, bool_and(f.dev) AS dev,
            v.severity, v.cve_id, v.summary, v.fixes,
            EXISTS (SELECT 1 FROM known_exploited_cves k WHERE k.cve_id = v.cve_id) AS exploited
       FROM dependency_findings f LEFT JOIN osv_vulns v ON v.osv_id = f.osv_id
      WHERE f.resolved_at IS NULL
      GROUP BY f.package, f.version, f.osv_id, v.osv_id`,
  );
  const alerts = await db.query<{ repo: string; kind: string; severity: Severity; title: string }>(
    'SELECT repo, kind, severity, title FROM repo_alerts WHERE resolved_at IS NULL',
  );
  const lines = [
    ...deps.rows.map((row) => {
      const severity = row.severity ?? 'unknown';
      const { fixedVersion, listed } = chooseFix(
        row.version,
        (row.fixes ?? []).filter((fix) => fix.name === row.package).map((fix) => fix.fixed),
      );
      const fix = fixedVersion ?? (listed?.length ? `one of ${listed.join(', ')}` : 'none listed');
      return {
        rank: row.exploited ? -1 : RANK[severity],
        text: [
          'package',
          `${row.package} ${row.version}`,
          row.exploited ? `${severity}, known exploited` : severity,
          row.cve_id ?? row.osv_id,
          `fixed in: ${fix}`,
          `repos: ${row.repos.map(short).join(', ')}`,
          row.dev ? 'development only' : 'used at run time',
          oneLine(row.summary ?? ''),
        ].join(' | '),
      };
    }),
    ...alerts.rows.map((row) => ({
      rank: RANK[row.severity],
      text: ['alert', row.kind, row.severity, `repo: ${short(row.repo)}`, oneLine(row.title)].join(
        ' | ',
      ),
    })),
  ];
  return lines
    .map(({ rank, text }) => ({ rank, text: text.slice(0, MAX_LINE) }))
    .sort((a, b) => a.rank - b.rank || (a.text < b.text ? -1 : 1))
    .map(({ text }) => text);
}

function briefPrompt(lines: string[]): string {
  const left = lines.length - MAX_LINES;
  return [
    'Write a short security brief in Korean for the owner of these repositories, a software developer. At most 500 words.',
    'Form: Markdown. "## 먼저 할 일": a numbered list of the actions in order of urgency, each with the package, the version to',
    'move to, the repositories and one sentence why. Join findings that one upgrade fixes. "## 이번 주에 할 일" and',
    '"## 지켜볼 것" for the rest, shorter. Leave out an empty section.',
    'Known exploited comes first, then what is used at run time, then development only. Name only versions from the list;',
    'when none is listed, say that there is no fixed version yet. Use no links, tables or code blocks.',
    '',
    `Open findings (${lines.length}):`,
    ...lines.slice(0, MAX_LINES),
    ...(left > 0 ? [`(${left} less severe findings are not in this list.)`] : []),
  ].join('\n');
}

const withoutLinks = (text: string) =>
  text.replace(/!?\[([^\][]*)\]\(\s*https?:[^)]*\)/gi, '$1').trim();

/**
 * Writes today's brief once. A day without an open finding, or with the findings of the last brief, makes no call to
 * shared-ai. An outage or an unusable answer throws, so the job runner tries again; a job that is off or over its cap
 * ends the run quietly.
 */
export async function makeSecurityBrief(
  db: Db,
  ai: AskAi,
  log: JobLog,
): Promise<{ made: boolean; reason?: 'no-finding' | 'unchanged' | 'off' | 'limit' }> {
  const lines = await findingLines(db);
  if (lines.length === 0) return { made: false, reason: 'no-finding' };
  const digest = createHash('sha256').update(lines.join('\n')).digest('hex');
  const last = await db.query<{ digest: string; today: boolean }>(
    `SELECT digest, day = (now() AT TIME ZONE 'Asia/Seoul')::date AS today
       FROM security_briefs ORDER BY day DESC LIMIT 1`,
  );
  if (last.rows[0]?.today || last.rows[0]?.digest === digest)
    return { made: false, reason: 'unchanged' };
  let answer: { text: string; tokens: number };
  try {
    answer = await ai.ask(BRIEF_JOB, briefPrompt(lines), { timeoutMs: TIMEOUT_MS });
  } catch (error) {
    if (error instanceof JobOff) return { made: false, reason: 'off' };
    if (error instanceof LimitReached) {
      log({ level: 'error', event: 'security_brief_limit_reached' });
      return { made: false, reason: 'limit' };
    }
    throw error;
  }
  const body = withoutLinks(answer.text);
  if (!body) throw new SummaryFailed('shared-ai answered with an empty brief', answer.tokens);
  await db.query(
    `INSERT INTO security_briefs (day, body, digest)
     VALUES ((now() AT TIME ZONE 'Asia/Seoul')::date, $1, $2) ON CONFLICT (day) DO NOTHING`,
    [body, digest],
  );
  return { made: true };
}

/** The latest brief, or null. Without an open finding there is none: the last one would name problems that are solved. */
export async function readSecurityBrief(db: Db): Promise<SecurityBrief | null> {
  const result = await db.query<{ day: string; body: string; created_at: Date }>(
    `SELECT day::text AS day, body, created_at FROM security_briefs
      WHERE EXISTS (SELECT 1 FROM dependency_findings WHERE resolved_at IS NULL)
         OR EXISTS (SELECT 1 FROM repo_alerts WHERE resolved_at IS NULL)
      ORDER BY day DESC LIMIT 1`,
  );
  const row = result.rows[0];
  return row ? { day: row.day, text: row.body, createdAt: row.created_at.toISOString() } : null;
}

export function securityBriefQueue(db: Db, ai: AskAi, log: JobLog): JobQueue {
  return {
    name: 'security-brief',
    policy: 'singleton',
    schedule: BRIEF_CRON,
    expireInSeconds: 900,
    // Each try may pay for the whole answer again.
    retryLimit: 2,
    async handler() {
      const result = await makeSecurityBrief(db, ai, log);
      // The result only says whether a brief was made: job rows and logs hold no finding.
      log({ event: 'security_brief_done', ...result });
      return result;
    },
  };
}
