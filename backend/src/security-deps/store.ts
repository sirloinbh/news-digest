import type { Db } from '../routes/shared.js';
import type { Severity } from '../security-feeds/types.js';
import type { OsvVuln } from './clients.js';

export type Finding = {
  repo: string;
  package: string;
  version: string;
  dev: boolean;
  osvId: string;
};

/**
 * Stores what this run found. A finding is new on its first insert; one that comes back after being resolved is open
 * again. Findings of a repo whose lockfile was read in this run and that were not seen again are resolved: a repo that
 * could not be read (`readRepos` leaves it out) keeps its findings as they were.
 */
export async function saveFindings(
  db: Db,
  findings: Finding[],
  readRepos: string[],
  startedAt: Date,
): Promise<{ added: number; resolved: number }> {
  let added = 0;
  if (findings.length > 0) {
    const rows = findings.map((f) => ({
      repo: f.repo,
      package: f.package,
      version: f.version,
      dev: f.dev,
      osv_id: f.osvId,
    }));
    const result = await db.query<{ inserted: boolean }>(
      `INSERT INTO dependency_findings (repo, package, version, dev, osv_id)
       SELECT x.repo, x.package, x.version, x.dev, x.osv_id
         FROM jsonb_to_recordset($1::jsonb) AS x(repo text, package text, version text, dev boolean, osv_id text)
       ON CONFLICT (repo, package, version, osv_id) DO UPDATE
          SET dev = EXCLUDED.dev, last_seen_at = now(), resolved_at = NULL,
              -- One that had been resolved is new again, so it is pushed again.
              notified_at = CASE WHEN dependency_findings.resolved_at IS NULL THEN dependency_findings.notified_at END
       RETURNING (xmax = 0) AS inserted`,
      [JSON.stringify(rows)],
    );
    added = result.rows.filter((row) => row.inserted).length;
  }
  const resolved =
    readRepos.length === 0
      ? { rowCount: 0 }
      : await db.query(
          `UPDATE dependency_findings SET resolved_at = now()
            WHERE repo = ANY($1::text[]) AND resolved_at IS NULL AND last_seen_at < $2`,
          [readRepos, startedAt.toISOString()],
        );
  return { added, resolved: resolved.rowCount ?? 0 };
}

/**
 * The OSV ids of open findings whose details are to be fetched: first the ones with none yet, newest finding first, then
 * the ones that have grown old, oldest first. An entry without a rating or a CVE id is read again after a day, because
 * those are what usually arrive later; the others after a week.
 */
export async function listIdsToFetch(db: Db, limit: number): Promise<string[]> {
  const result = await db.query<{ osv_id: string }>(
    `SELECT f.osv_id FROM dependency_findings f LEFT JOIN osv_vulns v ON v.osv_id = f.osv_id
      WHERE f.resolved_at IS NULL
        AND (v.fixes IS NULL
             OR v.fetched_at < now() - CASE WHEN v.severity = 'unknown' OR v.cve_id IS NULL
                                            THEN interval '20 hours' ELSE interval '7 days' END)
      GROUP BY f.osv_id, v.osv_id
      ORDER BY (v.fixes IS NULL) DESC, CASE WHEN v.fixes IS NOT NULL THEN v.fetched_at END, max(f.first_seen_at) DESC
      LIMIT $1`,
    [limit],
  );
  return result.rows.map((row) => row.osv_id);
}

export async function saveVuln(db: Db, vuln: OsvVuln): Promise<void> {
  await db.query(
    `INSERT INTO osv_vulns (osv_id, summary, severity, cve_id, aliases, fixes) VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (osv_id) DO UPDATE
        SET summary = EXCLUDED.summary, severity = EXCLUDED.severity, cve_id = EXCLUDED.cve_id,
            aliases = EXCLUDED.aliases, fixes = EXCLUDED.fixes, fetched_at = now()`,
    [
      vuln.id,
      vuln.summary,
      vuln.severity,
      vuln.cveId,
      JSON.stringify(vuln.aliases),
      JSON.stringify(vuln.fixes ?? []),
    ],
  );
}

type RepoFinding = {
  package: string;
  version: string;
  dev: boolean;
  osvId: string;
  summary: string;
  severity: Severity;
  cveId: string | null;
  url: string;
  firstSeenAt: string;
};
type RepoFindings = { repo: string; findings: RepoFinding[] };

const RANK: Record<Severity, number> = { critical: 0, high: 1, medium: 2, low: 3, unknown: 4 };

/** Open findings by repo, the repo with the most severe finding first and each repo's findings most severe first. */
export async function listFindingsByRepo(db: Db): Promise<RepoFindings[]> {
  const result = await db.query<{
    repo: string;
    package: string;
    version: string;
    dev: boolean;
    osv_id: string;
    summary: string | null;
    severity: Severity | null;
    cve_id: string | null;
    first_seen_at: Date;
  }>(
    `SELECT f.repo, f.package, f.version, f.dev, f.osv_id, v.summary, v.severity, v.cve_id, f.first_seen_at
       FROM dependency_findings f LEFT JOIN osv_vulns v ON v.osv_id = f.osv_id
      WHERE f.resolved_at IS NULL
      ORDER BY f.repo, f.package, f.version, f.osv_id`,
  );
  const byRepo = new Map<string, RepoFinding[]>();
  for (const row of result.rows) {
    const list = byRepo.get(row.repo) ?? [];
    list.push({
      package: row.package,
      version: row.version,
      dev: row.dev,
      osvId: row.osv_id,
      summary: row.summary ?? '',
      severity: row.severity ?? 'unknown',
      cveId: row.cve_id,
      url: `https://osv.dev/vulnerability/${encodeURIComponent(row.osv_id)}`,
      firstSeenAt: row.first_seen_at.toISOString(),
    });
    byRepo.set(row.repo, list);
  }
  const groups = [...byRepo.entries()].map(([repo, findings]) => ({
    repo,
    findings: findings.sort((a, b) => RANK[a.severity] - RANK[b.severity]),
  }));
  return groups.sort(
    (a, b) =>
      RANK[a.findings[0].severity] - RANK[b.findings[0].severity] || a.repo.localeCompare(b.repo),
  );
}
