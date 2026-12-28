import type { Db } from '../routes/shared.js';
import { SECURITY_NEWS_SOURCES } from './news.js';
import { extractCveIds } from './severity.js';
import type { Advisory, AffectedPackage, Severity } from './types.js';

/** Stores the advisories once per source and advisory id. A known one only gets its fields refreshed. Returns the new ones. */
export async function saveAdvisories(
  db: Db,
  sourceId: string,
  advisories: Advisory[],
): Promise<number> {
  const seen = new Set<string>();
  const rows = advisories
    .filter((a) => !seen.has(a.advisoryId) && seen.add(a.advisoryId))
    .map((a) => ({
      advisory_id: a.advisoryId,
      cve_id: a.cveId,
      title: a.title,
      severity: a.severity,
      cvss: a.cvss,
      url: a.url,
      published_at: a.publishedAt?.toISOString() ?? null,
      packages: a.packages,
    }));
  if (rows.length === 0) return 0;
  const result = await db.query<{ inserted: boolean }>(
    `INSERT INTO security_advisories (source_id, advisory_id, cve_id, title, severity, cvss, url, published_at, packages)
     SELECT $1, x.advisory_id, x.cve_id, x.title, x.severity, x.cvss, x.url, x.published_at, x.packages
       FROM jsonb_to_recordset($2::jsonb) AS x(
         advisory_id text, cve_id text, title text, severity text, cvss numeric, url text,
         published_at timestamptz, packages jsonb)
     ON CONFLICT (source_id, advisory_id) DO UPDATE
        SET cve_id = EXCLUDED.cve_id, title = EXCLUDED.title, severity = EXCLUDED.severity, cvss = EXCLUDED.cvss,
            url = EXCLUDED.url, packages = EXCLUDED.packages, last_seen_at = now()
     RETURNING (xmax = 0) AS inserted`,
    [sourceId, JSON.stringify(rows)],
  );
  return result.rows.filter((row) => row.inserted).length;
}

/** Adds the CVE ids of the known-exploited list; a known one stays. */
export async function saveExploitedCves(db: Db, cveIds: string[]): Promise<void> {
  if (cveIds.length === 0) return;
  await db.query(
    `INSERT INTO known_exploited_cves (cve_id) SELECT unnest($1::text[])
     ON CONFLICT (cve_id) DO NOTHING`,
    [cveIds],
  );
}

export async function hasExploitedCves(db: Db): Promise<boolean> {
  const result = await db.query('SELECT 1 FROM known_exploited_cves LIMIT 1');
  return result.rows.length > 0;
}

export type AdvisoryRow = {
  id: number;
  source: string;
  advisoryId: string;
  cveId: string | null;
  title: string;
  severity: Severity;
  cvss: number | null;
  url: string;
  publishedAt: string | null;
  packages: AffectedPackage[];
  /** True when the CISA known-exploited list has this CVE. */
  exploited: boolean;
  /** The repos with an open finding for this advisory (the lockfile check, #22), by `owner/repo`. */
  affects: string[];
};

/**
 * Advisories, newest first (at most 200). `severity` keeps one level; `exploited` marks a CVE that the CISA list has,
 * even when the advisory came from another source.
 */
export async function listAdvisories(db: Db, severity: Severity | null): Promise<AdvisoryRow[]> {
  const result = await db.query<{
    id: number;
    source: string;
    advisory_id: string;
    cve_id: string | null;
    title: string;
    severity: Severity;
    cvss: string | null;
    url: string;
    published_at: Date | null;
    packages: AffectedPackage[];
    exploited: boolean;
    affects: string[];
  }>(
    `SELECT a.id, s.name AS source, a.advisory_id, a.cve_id, a.title, a.severity, a.cvss, a.url, a.published_at,
            a.packages,
            (a.source_id = 'cisa-kev-advisories'
              OR EXISTS (SELECT 1 FROM known_exploited_cves k WHERE k.cve_id = a.cve_id)) AS exploited,
            ARRAY(SELECT DISTINCT f.repo FROM dependency_findings f
                    LEFT JOIN osv_vulns v ON v.osv_id = f.osv_id
                   WHERE f.resolved_at IS NULL
                     AND (f.osv_id = a.advisory_id OR v.aliases ? a.advisory_id
                          OR (a.cve_id IS NOT NULL AND (v.cve_id = a.cve_id OR v.aliases ? a.cve_id)))
                   ORDER BY 1) AS affects
       FROM security_advisories a JOIN sources s ON s.id = a.source_id
      WHERE ($1::text IS NULL OR a.severity = $1)
      ORDER BY a.published_at DESC NULLS LAST, a.id DESC
      LIMIT 200`,
    [severity],
  );
  return result.rows.map((row) => ({
    id: row.id,
    source: row.source,
    advisoryId: row.advisory_id,
    cveId: row.cve_id,
    title: row.title,
    severity: row.severity,
    cvss: row.cvss === null ? null : Number(row.cvss),
    url: row.url,
    publishedAt: row.published_at?.toISOString() ?? null,
    packages: row.packages,
    exploited: row.exploited,
    affects: row.affects,
  }));
}

export type NewsRow = {
  id: number;
  source: string;
  title: string;
  url: string;
  publishedAt: string | null;
  cveIds: string[];
};

/** The security news articles, newest first (at most 100). */
export async function listSecurityNews(db: Db): Promise<NewsRow[]> {
  const result = await db.query<{
    id: number;
    source: string;
    title: string;
    url: string;
    published_at: Date | null;
  }>(
    `SELECT a.id, s.name AS source, a.title, a.url, a.published_at
       FROM articles a JOIN sources s ON s.id = a.source_id
      WHERE a.source_id = ANY($1::text[])
      ORDER BY COALESCE(a.published_at, a.first_seen_at) DESC, a.id DESC
      LIMIT 100`,
    [[...SECURITY_NEWS_SOURCES]],
  );
  return result.rows.map((row) => ({
    id: row.id,
    source: row.source,
    title: row.title,
    url: row.url,
    publishedAt: row.published_at?.toISOString() ?? null,
    cveIds: extractCveIds(row.title),
  }));
}
