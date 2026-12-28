import type { Db } from '../routes/shared.js';
import { SEVERITIES, type Severity } from '../security-feeds/types.js';
import { type CheckState, readCheck } from './checks.js';
import type { AlertKind, RepoAlert } from './github.js';

/**
 * Stores what a run read. `readKinds` says which kinds of each repo were really read: an alert of a repo and kind that
 * were read but not seen again is resolved, while a kind that could not be read keeps its alerts as they were.
 */
export async function saveAlerts(
  db: Db,
  alerts: RepoAlert[],
  readKinds: Map<string, AlertKind[]>,
  startedAt: Date,
): Promise<{ added: number; resolved: number }> {
  let added = 0;
  if (alerts.length > 0) {
    const rows = alerts.map((a) => ({
      repo: a.repo,
      kind: a.kind,
      number: a.number,
      severity: a.severity,
      title: a.title,
      location: a.location,
      url: a.url,
      fix_url: a.fixUrl,
      created_at: a.createdAt.toISOString(),
    }));
    const result = await db.query<{ inserted: boolean }>(
      `INSERT INTO repo_alerts (repo, kind, number, severity, title, location, url, fix_url, created_at)
       SELECT x.repo, x.kind, x.number, x.severity, x.title, x.location, x.url, x.fix_url, x.created_at
         FROM jsonb_to_recordset($1::jsonb) AS x(repo text, kind text, number int, severity text, title text,
                                                 location text, url text, fix_url text, created_at timestamptz)
       ON CONFLICT (repo, kind, number) DO UPDATE
          SET severity = EXCLUDED.severity, title = EXCLUDED.title, location = EXCLUDED.location,
              last_seen_at = now(), resolved_at = NULL,
              -- One that had been resolved is new again, so it is pushed again.
              notified_at = CASE WHEN repo_alerts.resolved_at IS NULL THEN repo_alerts.notified_at END
       RETURNING (xmax = 0) AS inserted`,
      [JSON.stringify(rows)],
    );
    added = result.rows.filter((row) => row.inserted).length;
  }
  const pairs = [...readKinds].flatMap(([repo, kinds]) => kinds.map((kind) => ({ repo, kind })));
  let resolved = 0;
  if (pairs.length > 0) {
    const result = await db.query(
      `UPDATE repo_alerts a SET resolved_at = now()
        WHERE a.resolved_at IS NULL AND a.last_seen_at < $2
          AND EXISTS (SELECT 1 FROM jsonb_to_recordset($1::jsonb) AS p(repo text, kind text)
                       WHERE p.repo = a.repo AND p.kind = a.kind)`,
      [JSON.stringify(pairs), startedAt.toISOString()],
    );
    resolved = result.rowCount ?? 0;
  }
  return { added, resolved };
}

/**
 * Replaces the unreadable kinds of each repo that answered this run. A repo that did not answer keeps what it had, and
 * a repo that is no longer watched is dropped.
 */
export async function saveUnreadable(
  db: Db,
  unreadable: Map<string, AlertKind[]>,
  watched: readonly string[],
): Promise<void> {
  const pairs = [...unreadable].flatMap(([repo, kinds]) => kinds.map((kind) => ({ repo, kind })));
  await db.query(
    'DELETE FROM alert_unreadable WHERE repo = ANY($1::text[]) OR NOT (repo = ANY($2::text[]))',
    [[...unreadable.keys()], watched],
  );
  if (pairs.length === 0) return;
  await db.query(
    `INSERT INTO alert_unreadable (repo, kind)
     SELECT x.repo, x.kind FROM jsonb_to_recordset($1::jsonb) AS x(repo text, kind text)
     ON CONFLICT (repo, kind) DO NOTHING`,
    [JSON.stringify(pairs)],
  );
}

/** Records today's open counts by severity for the trend chart (a rerun on the same day overwrites it). */
export async function saveTrend(db: Db): Promise<void> {
  await db.query(
    `INSERT INTO alert_trend (day, severity, open_count)
     SELECT current_date, s.severity,
            (SELECT count(*) FROM repo_alerts a WHERE a.resolved_at IS NULL AND a.severity = s.severity)
       FROM unnest($1::text[]) AS s(severity)
     ON CONFLICT (day, severity) DO UPDATE SET open_count = EXCLUDED.open_count`,
    [SEVERITIES],
  );
}

type DashboardAlert = {
  kind: AlertKind;
  number: number;
  severity: Severity;
  title: string;
  location: string | null;
  url: string;
  fixUrl: string | null;
  ageDays: number;
};
export type Dashboard = {
  totals: Record<Severity, number>;
  repos: { repo: string; counts: Record<Severity, number>; alerts: DashboardAlert[] }[];
  trend: { day: string; total: number }[];
  /** The alert lists the token could not read, so their alerts are unknown. */
  unreadable: { repo: string; kinds: AlertKind[] }[];
  check: CheckState;
};

const RANK: Record<Severity, number> = { critical: 0, high: 1, medium: 2, low: 3, unknown: 4 };
const zero = (): Record<Severity, number> => ({
  critical: 0,
  high: 0,
  medium: 0,
  low: 0,
  unknown: 0,
});

/**
 * Open alerts by repo (the most severe repo first), the totals by severity, the daily trend of the last 30 days and
 * the lists that could not be read.
 */
export async function readDashboard(db: Db): Promise<Dashboard> {
  const rows = await db.query<{
    repo: string;
    kind: AlertKind;
    number: number;
    severity: Severity;
    title: string;
    location: string | null;
    url: string;
    fix_url: string | null;
    age_days: number;
  }>(
    `SELECT repo, kind, number, severity, title, location, url, fix_url,
            GREATEST(0, floor(extract(epoch FROM now() - created_at) / 86400))::int AS age_days
       FROM repo_alerts WHERE resolved_at IS NULL ORDER BY repo, number`,
  );
  const totals = zero();
  const byRepo = new Map<string, Dashboard['repos'][number]>();
  for (const r of rows.rows) {
    totals[r.severity]++;
    const entry = byRepo.get(r.repo) ?? { repo: r.repo, counts: zero(), alerts: [] };
    entry.counts[r.severity]++;
    entry.alerts.push({
      kind: r.kind,
      number: r.number,
      severity: r.severity,
      title: r.title,
      location: r.location,
      url: r.url,
      fixUrl: r.fix_url,
      ageDays: r.age_days,
    });
    byRepo.set(r.repo, entry);
  }
  const worst = (counts: Record<Severity, number>) => SEVERITIES.findIndex((s) => counts[s] > 0);
  const repos = [...byRepo.values()].sort(
    (a, b) => worst(a.counts) - worst(b.counts) || a.repo.localeCompare(b.repo),
  );
  for (const entry of repos)
    entry.alerts.sort((a, b) => RANK[a.severity] - RANK[b.severity] || b.ageDays - a.ageDays);
  const trend = await db.query<{ day: string; total: number }>(
    `SELECT to_char(day, 'YYYY-MM-DD') AS day, sum(open_count)::int AS total FROM alert_trend
      WHERE day > current_date - 30 GROUP BY day ORDER BY day`,
  );
  const unreadable = await db.query<{ repo: string; kinds: AlertKind[] }>(
    'SELECT repo, array_agg(kind ORDER BY kind) AS kinds FROM alert_unreadable GROUP BY repo ORDER BY repo',
  );
  const check = await readCheck(db, 'alerts');
  return { totals, repos, trend: trend.rows, unreadable: unreadable.rows, check };
}
