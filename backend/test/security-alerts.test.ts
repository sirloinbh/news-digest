import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';

import { Pool } from 'pg';

import { createApp } from '../src/app.js';
import { readCheck } from '../src/security-alerts/checks.js';
import { type AlertReader, createAlertReader } from '../src/security-alerts/github.js';
import { alertQueue } from '../src/security-alerts/queue.js';
import { readDashboard } from '../src/security-alerts/store.js';
import { HttpError } from '../src/standard/http.js';
import { NonRetryable } from '../src/standard/jobs.js';

// The alert dashboard (#24). Every GitHub answer is a made-up fixture: CI makes no network calls.

const job = { id: '1', queue: 'q', attempt: 1, requestId: null };
const quiet = () => undefined;
const stamp = '2026-01-01T00:00:00Z';

const FIXTURE: Record<string, unknown> = {
  'dependabot/alerts': [
    {
      number: 1,
      html_url: 'https://github.com/o/r/security/dependabot/1',
      created_at: stamp,
      security_advisory: { summary: 'Prototype pollution', severity: 'high' },
      dependency: { package: { name: 'left-pad' }, manifest_path: 'package-lock.json' },
    },
  ],
  'code-scanning/alerts': [
    {
      number: 2,
      html_url: 'https://github.com/o/r/security/code-scanning/2',
      created_at: stamp,
      rule: { description: 'Regex injection', security_severity_level: 'medium' },
      most_recent_instance: { location: { path: 'src/a.ts' } },
    },
  ],
  'secret-scanning/alerts': [
    {
      number: 3,
      html_url: 'https://github.com/o/r/security/secret-scanning/3',
      created_at: stamp,
      secret_type_display_name: 'AWS Access Key',
      secret: 'AKIA-NEVER-STORE-THIS',
    },
  ],
  issues: [
    {
      number: 4,
      html_url: 'https://github.com/o/r/issues/4',
      created_at: stamp,
      title: 'Rotate keys',
    },
    {
      number: 5,
      html_url: 'https://github.com/o/r/pull/5',
      created_at: stamp,
      title: 'A pull request',
      pull_request: {},
    },
  ],
};

const DENIED = 'Resource not accessible by personal access token';

function fixtureFetch(
  overrides: Record<string, number> = {},
  messages: Record<string, string> = {},
  headers: Record<string, string> = {},
) {
  const seen: { url: string; authorization: string | null }[] = [];
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    seen.push({ url, authorization: new Headers(init?.headers).get('authorization') });
    const key = Object.keys(FIXTURE).find((k) => url.includes(`/${k}`)) ?? '';
    if (overrides[key])
      return new Response(JSON.stringify({ message: messages[key] ?? DENIED }), {
        status: overrides[key],
        headers,
      });
    return new Response(JSON.stringify(FIXTURE[key]), { status: 200 });
  }) as typeof fetch;
  return { seen, fetchImpl };
}

test('the alert reader reads the four lists, keeps no secret value, and skips PRs in the issue list', async () => {
  const { seen, fetchImpl } = fixtureFetch();
  const { alerts, read } = await createAlertReader({ token: 'TOKEN', fetchImpl }).readAlerts('o/r');
  assert.deepEqual(read, ['dependabot', 'code-scanning', 'secret-scanning', 'issue']);
  assert.deepEqual(
    alerts.map((a) => [a.kind, a.number, a.severity, a.title, a.location]),
    [
      ['dependabot', 1, 'high', 'left-pad: Prototype pollution', 'package-lock.json'],
      ['code-scanning', 2, 'medium', 'Regex injection', 'src/a.ts'],
      ['secret-scanning', 3, 'critical', 'AWS Access Key', null],
      ['issue', 4, 'unknown', 'Rotate keys', null],
    ],
  );
  assert.equal(JSON.stringify(alerts).includes('NEVER-STORE'), false);
  assert.ok(seen.every((s) => s.authorization === 'Bearer TOKEN'));
  assert.ok(seen.some((s) => s.url.includes('labels=type%2Fsecurity')));
});

test('a feature that is off counts as no alerts, and other errors throw', async () => {
  const off = fixtureFetch(
    { 'secret-scanning/alerts': 404, 'code-scanning/alerts': 403, 'dependabot/alerts': 403 },
    {
      'code-scanning/alerts': 'Code scanning is not enabled for this repository.',
      'dependabot/alerts': 'Dependabot alerts are disabled for this repository.',
    },
  );
  const answer = await createAlertReader({ token: 't', fetchImpl: off.fetchImpl }).readAlerts(
    'o/r',
  );
  assert.deepEqual(answer.read, ['issue']);
  assert.deepEqual(answer.unreadable, []);
  const broken = fixtureFetch({ 'dependabot/alerts': 500 });
  await assert.rejects(
    createAlertReader({ token: 't', fetchImpl: broken.fetchImpl }).readAlerts('o/r'),
    (e) => e instanceof HttpError && e.status === 500,
  );
});

test('a permission 403, or a 404 on the issue list, is unreadable and not an empty list', async () => {
  const denied = fixtureFetch({ 'dependabot/alerts': 403, issues: 404 });
  const answer = await createAlertReader({ token: 't', fetchImpl: denied.fetchImpl }).readAlerts(
    'o/r',
  );
  assert.deepEqual(answer.read, ['code-scanning', 'secret-scanning']);
  assert.deepEqual(answer.unreadable, ['dependabot', 'issue']);
});

test('a rate limit throws a retryable error', async () => {
  const limits = [
    fixtureFetch({ 'dependabot/alerts': 429 }),
    fixtureFetch({ 'dependabot/alerts': 403 }, {}, { 'x-ratelimit-remaining': '0' }),
    fixtureFetch({ 'dependabot/alerts': 403 }, {}, { 'retry-after': '60' }),
    fixtureFetch(
      { 'dependabot/alerts': 403 },
      { 'dependabot/alerts': 'You have exceeded a secondary rate limit.' },
    ),
  ];
  for (const { fetchImpl } of limits)
    await assert.rejects(
      createAlertReader({ token: 't', fetchImpl }).readAlerts('o/r'),
      (e) => e instanceof HttpError && e.status === 429,
    );
});

// A database that only records, for the job rules.
const fakeDb = () => ({ query: async () => ({ rows: [], rowCount: 0 }) }) as never;

test('a kind that no repo can be read for fails the job; one repo that reads it does not', async () => {
  const reader = (denied: string[]): AlertReader => ({
    readAlerts: async (repo) =>
      denied.includes(repo)
        ? { alerts: [], read: ['issue'], unreadable: ['dependabot'] }
        : { alerts: [], read: ['issue', 'dependabot'], unreadable: [] },
  });
  await assert.rejects(
    alertQueue(fakeDb(), reader(['o/a', 'o/b']), ['o/a', 'o/b'], quiet).handler({}, job),
    (e) => e instanceof NonRetryable && /cannot read: dependabot/.test(e.message),
  );
  await alertQueue(fakeDb(), reader(['o/a']), ['o/a', 'o/b'], quiet).handler({}, job);
});

test('without the GitHub token the alert collector does nothing', async () => {
  const queue = alertQueue({} as never, undefined, ['o/r'], quiet);
  assert.equal(queue.name, 'security-alerts');
  assert.deepEqual(await queue.handler({}, job), { skipped: 'no token' });
});

test('when no repo can be read, a 4xx ends the job at once and other errors retry', async () => {
  const denied: AlertReader = {
    readAlerts: async () => Promise.reject(new HttpError(401, 'Bad credentials')),
  };
  await assert.rejects(
    alertQueue({} as never, denied, ['o/r'], quiet).handler({}, job),
    NonRetryable,
  );
  const busy: AlertReader = { readAlerts: async () => Promise.reject(new HttpError(503, 'busy')) };
  await assert.rejects(
    alertQueue({} as never, busy, ['o/r'], quiet).handler({}, job),
    (e) => e instanceof HttpError && !(e instanceof NonRetryable),
  );
});

// The store and the route need PostgreSQL: CI and a local test stack set TEST_DATABASE_URL.
async function ownDatabase(t: TestContext) {
  const source = new URL(process.env.TEST_DATABASE_URL ?? '');
  const name = `alerts_test_${process.pid}_${randomBytes(4).toString('hex')}`;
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
    '010_repo_alerts.sql',
    '022_alert_unreadable.sql',
    '009_dependency_findings.sql',
    '013_critical_notified.sql',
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

test('the dashboard shows open alerts by repo and severity, resolves fixed ones, and keeps unread kinds', async (t) => {
  if (!process.env.TEST_DATABASE_URL) return t.skip('TEST_DATABASE_URL is not set');
  const pool = await ownDatabase(t);
  const first = fixtureFetch();
  const reader = createAlertReader({ token: 't', fetchImpl: first.fetchImpl });
  const result = (await alertQueue(pool, reader, ['sirloinbh/a'], quiet).handler({}, job)) as {
    added: number;
    resolved: number;
  };
  assert.deepEqual([result.added, result.resolved], [4, 0]);
  let dash = await readDashboard(pool);
  assert.deepEqual(dash.totals, { critical: 1, high: 1, medium: 1, low: 0, unknown: 1 });
  assert.equal(dash.repos.length, 1);
  assert.deepEqual(
    dash.repos[0].alerts.map((a) => a.kind),
    ['secret-scanning', 'dependabot', 'code-scanning', 'issue'],
  );
  assert.ok(dash.repos[0].alerts[0].ageDays > 0);
  assert.equal(dash.trend.length, 1);
  assert.equal(dash.trend[0].total, 4);

  // Run 2: the Dependabot alert is fixed and code scanning is turned off; only the Dependabot alert resolves.
  FIXTURE['dependabot/alerts'] = [];
  const second = fixtureFetch({ 'code-scanning/alerts': 404 });
  await pool.query("UPDATE repo_alerts SET last_seen_at = now() - interval '1 day'");
  const again = (await alertQueue(
    pool,
    createAlertReader({ token: 't', fetchImpl: second.fetchImpl }),
    ['sirloinbh/a'],
    quiet,
  ).handler({}, job)) as { added: number; resolved: number };
  assert.deepEqual([again.added, again.resolved], [0, 1]);
  dash = await readDashboard(pool);
  assert.deepEqual(dash.totals, { critical: 1, high: 0, medium: 1, low: 0, unknown: 1 });
  assert.equal(dash.trend.length, 1);
  assert.equal(dash.trend[0].total, 3);
});

test('unread lists are stored per repo, keep their alerts and clear once they can be read', async (t) => {
  if (!process.env.TEST_DATABASE_URL) return t.skip('TEST_DATABASE_URL is not set');
  const pool = await ownDatabase(t);
  const run = (fetchImpl: typeof fetch) =>
    alertQueue(pool, createAlertReader({ token: 't', fetchImpl }), ['sirloinbh/a'], quiet).handler(
      {},
      job,
    );
  await run(fixtureFetch().fetchImpl);
  const before = (await readDashboard(pool)).totals;
  await pool.query("UPDATE repo_alerts SET last_seen_at = now() - interval '1 day'");

  await assert.rejects(
    run(fixtureFetch({ 'secret-scanning/alerts': 403 }).fetchImpl),
    NonRetryable,
  );
  let dash = await readDashboard(pool);
  assert.deepEqual(dash.unreadable, [{ repo: 'sirloinbh/a', kinds: ['secret-scanning'] }]);
  assert.equal(dash.totals.critical, before.critical);

  await run(fixtureFetch().fetchImpl);
  dash = await readDashboard(pool);
  assert.deepEqual(dash.unreadable, []);
});

test('the alerts route answers the dashboard', async (t) => {
  if (!process.env.TEST_DATABASE_URL) return t.skip('TEST_DATABASE_URL is not set');
  const pool = await ownDatabase(t);
  const server = createApp(pool).listen(0);
  t.after(() => void server.close());
  const res = await fetch(
    `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/security/alerts`,
  );
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), {
    totals: { critical: 0, high: 0, medium: 0, low: 0, unknown: 0 },
    repos: [],
    trend: [],
    unreadable: [],
    check: { lastSuccessAt: null, unreadRepos: [] },
  });
});

test('the alerts check is recorded with the repos it could not read, and not when none could be read', async (t) => {
  if (!process.env.TEST_DATABASE_URL) return t.skip('TEST_DATABASE_URL is not set');
  const pool = await ownDatabase(t);
  assert.deepEqual(await readCheck(pool, 'alerts'), { lastSuccessAt: null, unreadRepos: [] });
  const reader = (failing: string[]): AlertReader => ({
    readAlerts: (repo) =>
      failing.includes(repo)
        ? Promise.reject(new HttpError(503, 'busy'))
        : Promise.resolve({ alerts: [], read: ['dependabot'], unreadable: [] }),
  });
  const repos = ['sirloinbh/a', 'sirloinbh/b'];
  await assert.rejects(alertQueue(pool, reader(repos), repos, quiet).handler({}, job));
  assert.equal((await readDashboard(pool)).check.lastSuccessAt, null);
  await alertQueue(pool, reader(['sirloinbh/b']), repos, quiet).handler({}, job);
  const { check } = await readDashboard(pool);
  assert.ok(check.lastSuccessAt);
  assert.deepEqual(check.unreadRepos, ['sirloinbh/b']);
});
