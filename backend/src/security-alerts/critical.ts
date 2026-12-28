import type { Db } from '../routes/shared.js';
import type { JobLog, JobQueue } from '../standard/jobs.js';
import { chooseFix } from './fix-version.js';

// The rule of #25: a finding that is critical or on the CISA known-exploited list and affects one of my repos is new
// until it has been pushed. Two kinds: a vulnerable npm package found in a lockfile (#22) and a critical alert read
// from GitHub (#24: Dependabot, code scanning, secret scanning). Each gets an issue draft with the repo, package and
// fix version, so a fix issue can be opened without looking things up. A secret alert names only the secret type.

export type CriticalAlert = {
  /** `dependency` rows come from dependency_findings, `alert` rows from repo_alerts. */
  kind: 'dependency' | 'alert';
  id: number;
  repo: string;
  title: string;
  /** True when the CVE is on the CISA known-exploited list. */
  exploited: boolean;
  url: string;
  draft: { title: string; body: string };
};

/** Delivers the push and returns the ones it delivered; only those are marked, so the rest are tried again. */
export type NotifyCritical = (alerts: CriticalAlert[]) => Promise<CriticalAlert[]>;

const short = (repo: string) => repo.slice(repo.indexOf('/') + 1);

type DependencyInput = {
  repo: string;
  package: string;
  version: string;
  osvId: string;
  cveId: string | null;
  summary: string;
  exploited: boolean;
  fixedVersion: string | null;
  /** The fixed versions to show when none of them can be picked for the installed one. */
  listedVersions?: string[];
  url: string;
};

/** The issue text for a vulnerable package: what, where, and the version to move to. */
export function dependencyDraft(input: DependencyInput): CriticalAlert['draft'] {
  const id = input.cveId ?? input.osvId;
  const fix = input.fixedVersion
    ? `Upgrade to ${input.fixedVersion} or later.`
    : input.listedVersions?.length
      ? `Fixed versions listed: ${input.listedVersions.join(', ')}. Check the advisory for the one that covers ${input.version}.`
      : 'No fixed version is listed yet; check the advisory.';
  return {
    title: `security: upgrade ${input.package} (${id})`,
    body: [
      '## Summary',
      `${input.package} ${input.version} in ${short(input.repo)} has a ${input.exploited ? 'known-exploited ' : ''}critical vulnerability (${id}).`,
      input.summary ? `\n${input.summary}` : '',
      '',
      '## Tasks',
      `- [ ] ${fix}`,
      '- [ ] Run the checks and merge',
      '',
      '## Done when',
      `- [ ] ${input.package} in the lockfile is not affected by ${id}`,
      '',
      `Advisory: ${input.url}`,
    ]
      .filter((line, index, all) => line !== '' || all[index - 1] !== '')
      .join('\n'),
  };
}

type AlertInput = {
  repo: string;
  kind: string;
  title: string;
  location: string | null;
  url: string;
  exploited: boolean;
};

/** The issue text for a critical GitHub alert. The secret itself is never part of it. */
export function alertDraft(input: AlertInput): CriticalAlert['draft'] {
  const where = input.location ? ` in ${input.location}` : '';
  return {
    title: `security: fix the critical ${input.kind} alert in ${short(input.repo)}`,
    body: [
      '## Summary',
      `${input.title}${where} (${input.kind}, ${short(input.repo)}).`,
      '',
      '## Tasks',
      '- [ ] Fix or dismiss the alert with a reason',
      input.kind === 'secret-scanning'
        ? '- [ ] Rotate the secret'
        : '- [ ] Run the checks and merge',
      '',
      `Alert: ${input.url}`,
    ].join('\n'),
  };
}

/** Open findings and alerts that are critical or exploited; by default only those not pushed yet. */
export async function listCritical(db: Db, onlyNew = true): Promise<CriticalAlert[]> {
  const deps = await db.query<{
    id: number;
    repo: string;
    package: string;
    version: string;
    osv_id: string;
    cve_id: string | null;
    summary: string;
    exploited: boolean;
    osv_fixes: { name: string; fixed: string }[] | null;
    advisory_fixed: string[] | null;
  }>(
    `SELECT f.id, f.repo, f.package, f.version, f.osv_id, v.cve_id, v.summary,
            EXISTS (SELECT 1 FROM security_advisories k
                     WHERE k.source_id = 'cisa-kev-advisories' AND v.cve_id IS NOT NULL AND k.cve_id = v.cve_id) AS exploited,
            v.fixes AS osv_fixes,
            (SELECT array_agg(p ->> 'fixed') FROM security_advisories a, jsonb_array_elements(a.packages) p
              WHERE (a.advisory_id = f.osv_id OR (v.cve_id IS NOT NULL AND a.cve_id = v.cve_id))
                AND p ->> 'name' = f.package AND p ->> 'fixed' IS NOT NULL) AS advisory_fixed
       FROM dependency_findings f JOIN osv_vulns v ON v.osv_id = f.osv_id
      WHERE f.resolved_at IS NULL AND ($1 = false OR f.notified_at IS NULL)
        AND (v.severity = 'critical'
             OR EXISTS (SELECT 1 FROM security_advisories k
                         WHERE k.source_id = 'cisa-kev-advisories' AND v.cve_id IS NOT NULL AND k.cve_id = v.cve_id))
      ORDER BY f.id`,
    [onlyNew],
  );
  const alerts = await db.query<{
    id: number;
    repo: string;
    kind: string;
    title: string;
    location: string | null;
    url: string;
  }>(
    `SELECT id, repo, kind, title, location, url FROM repo_alerts
      WHERE resolved_at IS NULL AND ($1 = false OR notified_at IS NULL) AND severity = 'critical' ORDER BY id`,
    [onlyNew],
  );
  return [
    ...deps.rows.map((row): CriticalAlert => {
      const url = `https://osv.dev/vulnerability/${encodeURIComponent(row.osv_id)}`;
      // OSV's own ranges first; the stored GitHub advisory only when OSV names no fix for the package.
      const fromOsv = (row.osv_fixes ?? [])
        .filter((fix) => fix.name === row.package)
        .map((fix) => fix.fixed);
      const fix = chooseFix(
        row.version,
        fromOsv.length > 0 ? fromOsv : (row.advisory_fixed ?? []),
      );
      const input: DependencyInput = {
        repo: row.repo,
        package: row.package,
        version: row.version,
        osvId: row.osv_id,
        cveId: row.cve_id,
        summary: row.summary,
        exploited: row.exploited,
        fixedVersion: fix.fixedVersion,
        listedVersions: fix.listed,
        url,
      };
      return {
        kind: 'dependency',
        id: row.id,
        repo: row.repo,
        exploited: row.exploited,
        url,
        title: `${row.package} ${row.version}: ${row.cve_id ?? row.osv_id}`,
        draft: dependencyDraft(input),
      };
    }),
    ...alerts.rows.map((row): CriticalAlert => ({
      kind: 'alert',
      id: row.id,
      repo: row.repo,
      exploited: false,
      url: row.url,
      title: row.title,
      draft: alertDraft({ ...row, exploited: false }),
    })),
  ];
}

async function markCriticalNotified(db: Db, delivered: CriticalAlert[]): Promise<void> {
  for (const [kind, table] of [
    ['dependency', 'dependency_findings'],
    ['alert', 'repo_alerts'],
  ] as const) {
    const ids = delivered.filter((a) => a.kind === kind).map((a) => a.id);
    if (ids.length > 0)
      await db.query(`UPDATE ${table} SET notified_at = now() WHERE id = ANY($1::bigint[])`, [ids]);
  }
}

/**
 * The daily watch (#25), after the dependency check (06:10) and the alert collector (06:40): push what is new and
 * critical or exploited. Without a push channel (lane-5's shared module, #42) nothing is marked, so everything that is
 * new is pushed once the channel is set up; the run only counts them in the log.
 */
export function criticalQueue(db: Db, log: JobLog, notify?: NotifyCritical): JobQueue {
  return {
    name: 'security-critical',
    policy: 'singleton',
    schedule: '5 7 * * *',
    expireInSeconds: 300,
    async handler() {
      const fresh = await listCritical(db);
      let pushed = 0;
      if (fresh.length > 0 && notify) {
        const delivered = await notify(fresh);
        await markCriticalNotified(db, delivered);
        pushed = delivered.length;
      }
      log({ event: 'critical_done', fresh: fresh.length, pushed, pushConfigured: Boolean(notify) });
      return { fresh: fresh.length, pushed };
    },
  };
}
