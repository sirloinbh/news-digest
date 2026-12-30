import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';

import { Pool } from 'pg';

import { createApp } from '../src/app.js';
import type { Http } from '../src/collect/types.js';
import {
  alertDraft,
  criticalQueue,
  dependencyDraft,
  listCritical,
  type NotifyCritical,
} from '../src/security-alerts/critical.js';
import { chooseFix } from '../src/security-alerts/fix-version.js';
import { saveAlerts } from '../src/security-alerts/store.js';
import { listIdsToFetch, saveFindings, saveVuln } from '../src/security-deps/store.js';
import { cisaKevAdvisories } from '../src/security-feeds/cisa-kev-advisories.js';
import { advisoryQueue } from '../src/security-feeds/queue.js';
import { saveAdvisories, saveExploitedCves } from '../src/security-feeds/store.js';
import { listen } from './listen.js';

// The critical-finding watch (#25). Fixtures only: no push channel exists yet, so the notifier is a fake.

const job = { id: '1', queue: 'q', attempt: 1, requestId: null };
const quiet = () => undefined;

test('the dependency issue draft names the repo, package, version and the fix version', () => {
  const draft = dependencyDraft({
    repo: 'sirloinbh/workout-memo',
    package: 'left-pad',
    version: '1.3.0',
    osvId: 'GHSA-1',
    cveId: 'CVE-2026-1111',
    summary: 'Prototype pollution',
    exploited: true,
    fixedVersion: '1.3.1',
    url: 'https://osv.dev/vulnerability/GHSA-1',
  });
  assert.equal(draft.title, 'security: upgrade left-pad (CVE-2026-1111)');
  assert.match(
    draft.body,
    /left-pad 1\.3\.0 in workout-memo has a known-exploited critical vulnerability \(CVE-2026-1111\)/,
  );
  assert.match(draft.body, /Upgrade to 1\.3\.1 or later\./);
  assert.match(draft.body, /Prototype pollution/);
  const none = dependencyDraft({
    repo: 'o/r',
    package: 'x',
    version: '1.0.0',
    osvId: 'GHSA-2',
    cveId: null,
    summary: '',
    exploited: false,
    fixedVersion: null,
    url: 'u',
  });
  assert.match(none.body, /No fixed version is listed yet/);
  assert.doesNotMatch(none.body, /known-exploited/);
});

test('the fix version is the lowest one above the installed version', () => {
  const fixes = ['4.17.1', '5.2.0'];
  assert.equal(chooseFix('5.1.0', fixes).fixedVersion, '5.2.0');
  assert.equal(chooseFix('4.0.0', fixes).fixedVersion, '4.17.1');
  assert.equal(chooseFix('9.0.0', ['10.0.1', '9.2.3']).fixedVersion, '9.2.3');
  assert.equal(chooseFix('9.3.0', ['10.0.1', '9.2.3']).fixedVersion, '10.0.1');
  assert.equal(chooseFix('2.0.0-rc.1', ['2.0.0']).fixedVersion, '2.0.0');
  assert.equal(chooseFix('2.0.0-rc.2', ['2.0.0-rc.10']).fixedVersion, '2.0.0-rc.10');
  assert.deepEqual(chooseFix('6.0.0', fixes), { fixedVersion: null, listed: fixes });
  assert.deepEqual(chooseFix('1.0.0', []), { fixedVersion: null, listed: [] });
  const draft = dependencyDraft({
    repo: 'o/r',
    package: 'x',
    version: '6.0.0',
    osvId: 'GHSA-3',
    cveId: null,
    summary: '',
    exploited: false,
    fixedVersion: null,
    listedVersions: fixes,
    url: 'u',
  });
  assert.match(draft.body, /Fixed versions listed: 4\.17\.1, 5\.2\.0\./);
});

test('the alert issue draft never holds a secret value and asks to rotate a leaked secret', () => {
  const draft = alertDraft({
    repo: 'sirloinbh/a',
    kind: 'secret-scanning',
    title: 'AWS Access Key',
    location: null,
    url: 'https://github.com/o/r/security/secret-scanning/3',
    exploited: false,
  });
  assert.equal(draft.title, 'security: fix the critical secret-scanning alert in a');
  assert.match(draft.body, /Rotate the secret/);
});

test('without a push channel the watch counts the new ones and marks nothing', async () => {
  const queries: string[] = [];
  const db = {
    query: (text: string) => (queries.push(text), Promise.resolve({ rows: [], rowCount: 0 })),
  };
  assert.deepEqual(await criticalQueue(db as never, quiet).handler({}, job), {
    fresh: 0,
    pushed: 0,
  });
  assert.equal(
    queries.some((q) => q.startsWith('UPDATE')),
    false,
  );
});

// The rule and the marking need PostgreSQL: CI and a local test stack set TEST_DATABASE_URL.
async function ownDatabase(t: TestContext) {
  const source = new URL(process.env.TEST_DATABASE_URL ?? '');
  const name = `critical_test_${process.pid}_${randomBytes(4).toString('hex')}`;
  const adminUrl = new URL(source);
  adminUrl.pathname = '/postgres';
  const admin = new Pool({ connectionString: adminUrl.toString(), max: 1 });
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(source);
  url.pathname = `/${name}`;
  const pool = new Pool({ connectionString: url.toString() });
  pool.on('error', () => undefined);
  t.after(async () => {
    await pool.end();
    for (let tries = 0; ; tries++) {
      try {
        await admin.query(`DROP DATABASE IF EXISTS ${name}`);
        break;
      } catch (error) {
        if ((error as { code?: string }).code !== '55006' || tries >= 50) throw error;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }
    await admin.end();
  });
  for (const file of [
    '003_articles.sql',
    '008_security_advisories.sql',
    '009_dependency_findings.sql',
    '010_repo_alerts.sql',
    '013_critical_notified.sql',
    '023_known_exploited_cves.sql',
    '024_osv_fixes.sql',
    '025_security_checks.sql',
  ]) {
    await pool.query(
      readFileSync(join(import.meta.dirname, '../../database/migrations', file), 'utf8'),
    );
  }
  await pool.query(
    "INSERT INTO sources (id, name) VALUES ('github-advisories', 'GitHub Advisory Database')",
  );
  return pool;
}

async function seed(pool: Pool) {
  await pool.query(
    "INSERT INTO sources (id, name) VALUES ('github-advisories', 'GitHub'), ('cisa-kev-advisories', 'CISA') ON CONFLICT DO NOTHING",
  );
  const adv = (
    advisoryId: string,
    cveId: string | null,
    packages: { ecosystem: string; name: string; range: string | null; fixed: string | null }[],
  ) => ({
    advisoryId,
    cveId,
    title: advisoryId,
    severity: 'critical' as const,
    cvss: 9.8,
    url: 'https://example.com/' + advisoryId,
    publishedAt: new Date(),
    packages,
  });
  await saveAdvisories(pool, 'github-advisories', [
    adv('GHSA-1', 'CVE-2026-1111', [
      { ecosystem: 'npm', name: 'left-pad', range: '< 1.3.1', fixed: '1.3.1' },
    ]),
  ]);
  // A high advisory that the CISA list marks as exploited, and a plain high one.
  await saveAdvisories(pool, 'cisa-kev-advisories', [
    { ...adv('CVE-2026-2222', 'CVE-2026-2222', []), severity: 'unknown' as const },
  ]);
  await saveExploitedCves(pool, ['CVE-2026-2222']);
  const finding = (repo: string, pkg: string, osvId: string) => ({
    repo,
    package: pkg,
    version: '1.0.0',
    dev: false,
    osvId,
  });
  await saveFindings(
    pool,
    [
      finding('sirloinbh/a', 'left-pad', 'GHSA-1'),
      finding('sirloinbh/a', 'exploited-lib', 'GHSA-2'),
      finding('sirloinbh/b', 'plain-lib', 'GHSA-3'),
    ],
    ['sirloinbh/a', 'sirloinbh/b'],
    new Date(0),
  );
  const vuln = (id: string, severity: 'critical' | 'high', cveId: string | null) => ({
    id,
    summary: 'About ' + id,
    severity,
    cveId,
    aliases: cveId ? [cveId] : [],
  });
  await saveVuln(pool, vuln('GHSA-1', 'critical', 'CVE-2026-1111'));
  await saveVuln(pool, vuln('GHSA-2', 'high', 'CVE-2026-2222'));
  await saveVuln(pool, vuln('GHSA-3', 'high', 'CVE-2026-3333'));
  await saveAlerts(
    pool,
    [
      {
        repo: 'sirloinbh/a',
        kind: 'secret-scanning',
        number: 3,
        severity: 'critical',
        title: 'AWS Access Key',
        location: null,
        url: 'https://github.com/o/r/3',
        fixUrl: null,
        createdAt: new Date(),
      },
    ],
    new Map([['sirloinbh/a', ['secret-scanning']]]),
    new Date(0),
  );
}

test('a critical or exploited finding is pushed once; a failed push is tried again; a plain high one is never pushed', async (t) => {
  if (!process.env.TEST_DATABASE_URL) return t.skip('TEST_DATABASE_URL is not set');
  const pool = await ownDatabase(t);
  await seed(pool);
  const fresh = await listCritical(pool);
  assert.deepEqual(
    fresh.map((a) => [a.kind, a.repo, a.title, a.exploited]),
    [
      ['dependency', 'sirloinbh/a', 'left-pad 1.0.0: CVE-2026-1111', false],
      ['dependency', 'sirloinbh/a', 'exploited-lib 1.0.0: CVE-2026-2222', true],
      ['alert', 'sirloinbh/a', 'AWS Access Key', false],
    ],
  );
  assert.match(fresh[0].draft.body, /Upgrade to 1\.3\.1 or later\./);

  // The fixture critical advisory sends a push (done-when); the channel delivers only the first of the three.
  const sent: string[][] = [];
  const first: NotifyCritical = (alerts) => (
    sent.push(alerts.map((a) => a.title)),
    Promise.resolve(alerts.slice(0, 1))
  );
  assert.deepEqual(await criticalQueue(pool, quiet, first).handler({}, job), {
    fresh: 3,
    pushed: 1,
  });
  assert.equal(sent[0].length, 3);
  const second: NotifyCritical = (alerts) => (
    sent.push(alerts.map((a) => a.title)),
    Promise.resolve(alerts)
  );
  assert.deepEqual(await criticalQueue(pool, quiet, second).handler({}, job), {
    fresh: 2,
    pushed: 2,
  });
  assert.deepEqual(await criticalQueue(pool, quiet, second).handler({}, job), {
    fresh: 0,
    pushed: 0,
  });
  assert.equal(sent.length, 2, 'nothing is sent when nothing is new');
  assert.equal(
    (await listCritical(pool, false)).length,
    3,
    'the list route still shows pushed ones',
  );
});

test('the draft takes the fix from OSV, for the installed release line', async (t) => {
  if (!process.env.TEST_DATABASE_URL) return t.skip('TEST_DATABASE_URL is not set');
  const pool = await ownDatabase(t);
  await saveFindings(
    pool,
    [{ repo: 'sirloinbh/a', package: 'lines', version: '5.1.0', dev: false, osvId: 'GHSA-OSV' }],
    ['sirloinbh/a'],
    new Date(0),
  );
  await saveVuln(pool, {
    id: 'GHSA-OSV',
    summary: 'Only in OSV',
    severity: 'critical',
    cveId: null,
    aliases: [],
    fixes: [
      { name: 'lines', fixed: '4.17.1' },
      { name: 'lines', fixed: '5.2.0' },
      { name: 'other', fixed: '5.1.1' },
    ],
  });
  const [alert] = await listCritical(pool);
  assert.match(alert.draft.body, /Upgrade to 5\.2\.0 or later\./);
});

test('a finding whose CVE is older than the newest 100 known-exploited entries is critical', async (t) => {
  if (!process.env.TEST_DATABASE_URL) return t.skip('TEST_DATABASE_URL is not set');
  const pool = await ownDatabase(t);
  const vulnerabilities = Array.from({ length: 150 }, (_, i) => ({
    cveID: `CVE-2025-${10_000 + i}`,
    dateAdded: new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10),
  }));
  const http: Http = {
    get: () =>
      Promise.resolve({
        status: 200,
        body: JSON.stringify({ vulnerabilities }),
        etag: null,
        lastModified: null,
      }),
  };
  await advisoryQueue(pool, cisaKevAdvisories, http, quiet).handler({}, job);
  await saveFindings(
    pool,
    [
      {
        repo: 'sirloinbh/a',
        package: 'old-lib',
        version: '1.0.0',
        dev: false,
        osvId: 'GHSA-OLD',
      },
    ],
    ['sirloinbh/a'],
    new Date(0),
  );
  await saveVuln(pool, {
    id: 'GHSA-OLD',
    summary: 'Old but exploited',
    severity: 'high',
    cveId: 'CVE-2025-10000',
    aliases: ['CVE-2025-10000'],
  });
  assert.deepEqual(
    (await listCritical(pool)).map((a) => [a.title, a.exploited]),
    [['old-lib 1.0.0: CVE-2025-10000', true]],
  );
  const { rows } = await pool.query<{ total: number }>(
    'SELECT count(*)::int AS total FROM security_advisories',
  );
  assert.equal(rows[0].total, 100);
});

test('a finding or alert that returns after being resolved is new again; one that stays open is not', async (t) => {
  if (!process.env.TEST_DATABASE_URL) return t.skip('TEST_DATABASE_URL is not set');
  const pool = await ownDatabase(t);
  const finding = [
    { repo: 'sirloinbh/a', package: 'lib', version: '1.0.0', dev: false, osvId: 'GHSA-BACK' },
  ];
  const alert = {
    repo: 'sirloinbh/a',
    kind: 'dependabot' as const,
    number: 1,
    severity: 'critical' as const,
    title: 'Bad library',
    location: null,
    url: 'https://github.com/sirloinbh/a/security/dependabot/1',
    fixUrl: null,
    createdAt: new Date('2026-12-01'),
  };
  const repos = ['sirloinbh/a'];
  const read = new Map([['sirloinbh/a', ['dependabot' as const]]]);
  const later = () => new Date(Date.now() + 60_000);
  await saveVuln(pool, {
    id: 'GHSA-BACK',
    summary: 'Comes back',
    severity: 'critical',
    cveId: null,
    aliases: [],
  });
  await saveFindings(pool, finding, repos, new Date(0));
  await saveAlerts(pool, [alert], read, new Date(0));
  const sent: string[] = [];
  const notify: NotifyCritical = (alerts) => {
    sent.push(...alerts.map((a) => a.kind));
    return Promise.resolve(alerts);
  };
  const run = () => criticalQueue(pool, quiet, notify).handler({}, job);
  await run();
  await saveFindings(pool, finding, repos, new Date(0));
  await saveAlerts(pool, [alert], read, new Date(0));
  await run();
  assert.equal(sent.length, 2, 'what stays open is pushed once');
  await saveFindings(pool, [], repos, later());
  await saveAlerts(pool, [], read, later());
  await saveFindings(pool, finding, repos, new Date(0));
  await saveAlerts(pool, [alert], read, new Date(0));
  await run();
  await run();
  assert.deepEqual(sent, ['dependency', 'alert', 'dependency', 'alert']);
});

test('old OSV details are fetched again, so a rating or CVE id that comes later is seen', async (t) => {
  if (!process.env.TEST_DATABASE_URL) return t.skip('TEST_DATABASE_URL is not set');
  const pool = await ownDatabase(t);
  const ids = ['GHSA-UNRATED', 'GHSA-RATED', 'GHSA-NEW'];
  await saveFindings(
    pool,
    ids.map((osvId) => ({
      repo: 'sirloinbh/a',
      package: osvId.toLowerCase(),
      version: '1.0.0',
      dev: false,
      osvId,
    })),
    ['sirloinbh/a'],
    new Date(0),
  );
  const vuln = (id: string, severity: 'unknown' | 'high' | 'critical', cveId: string | null) => ({
    id,
    summary: id,
    severity,
    cveId,
    aliases: [],
    fixes: [],
  });
  await saveVuln(pool, vuln('GHSA-UNRATED', 'unknown', null));
  await saveVuln(pool, vuln('GHSA-RATED', 'high', 'CVE-2026-0001'));
  assert.deepEqual(await listIdsToFetch(pool, 10), ['GHSA-NEW'], 'fresh details are kept');
  await pool.query("UPDATE osv_vulns SET fetched_at = now() - interval '2 days'");
  assert.deepEqual(await listIdsToFetch(pool, 10), ['GHSA-NEW', 'GHSA-UNRATED']);
  await pool.query("UPDATE osv_vulns SET fetched_at = now() - interval '8 days'");
  assert.deepEqual((await listIdsToFetch(pool, 10)).sort(), [
    'GHSA-NEW',
    'GHSA-RATED',
    'GHSA-UNRATED',
  ]);
  assert.deepEqual(await listIdsToFetch(pool, 1), ['GHSA-NEW'], 'missing ones come first');
  assert.deepEqual(await listCritical(pool), []);
  await saveVuln(pool, vuln('GHSA-UNRATED', 'critical', 'CVE-2026-0002'));
  assert.deepEqual(
    (await listCritical(pool)).map((a) => a.title),
    ['ghsa-unrated 1.0.0: CVE-2026-0002'],
  );
});

test('the critical route lists the open critical findings with their issue drafts', async (t) => {
  if (!process.env.TEST_DATABASE_URL) return t.skip('TEST_DATABASE_URL is not set');
  const pool = await ownDatabase(t);
  await seed(pool);
  const server = await listen(createApp(pool));
  t.after(() => void server.close());
  const res = await fetch(
    `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/security/critical`,
  );
  const body = (await res.json()) as { critical: { title: string; draft: { title: string } }[] };
  assert.equal(res.status, 200);
  assert.equal(body.critical.length, 3);
  assert.equal(body.critical[0].draft.title, 'security: upgrade left-pad (CVE-2026-1111)');
});
