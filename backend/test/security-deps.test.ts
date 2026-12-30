import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';

import { Pool } from 'pg';

import { createApp } from '../src/app.js';
import type { CheckState } from '../src/security-alerts/checks.js';
import {
  createGithubReader,
  createOsvClient,
  type GithubReader,
  type OsvClient,
} from '../src/security-deps/clients.js';
import { parseLockfile } from '../src/security-deps/lockfile.js';
import { dependencyQueue, reposFromEnv } from '../src/security-deps/queue.js';
import { listFindingsByRepo, saveFindings } from '../src/security-deps/store.js';
import { listAdvisories, saveAdvisories } from '../src/security-feeds/store.js';
import { HttpError } from '../src/standard/http.js';
import { NonRetryable } from '../src/standard/jobs.js';
import { useDatabaseClock } from './database-clock.js';
import { listen } from './listen.js';

// The dependency check (#22). Every GitHub and OSV answer here is a made-up fixture: CI makes no network calls.

const LOCK = JSON.stringify({
  lockfileVersion: 3,
  packages: {
    '': { name: 'app', version: '1.0.0' },
    backend: { name: 'backend', version: '1.0.0' },
    'node_modules/left-pad': { version: '1.3.0' },
    'node_modules/@scope/tool': { version: '2.0.0', dev: true },
    'node_modules/a/node_modules/left-pad': { version: '1.3.0', dev: true },
    'node_modules/b/node_modules/left-pad': { version: '1.2.0' },
    'node_modules/backend': { resolved: 'backend', link: true },
    'node_modules/no-version': {},
  },
});

test('parseLockfile lists each installed name and version once, with the production flag', () => {
  const packages = parseLockfile(LOCK);
  assert.deepEqual(
    packages.map((p) => [p.name, p.version, p.dev]),
    [
      ['left-pad', '1.3.0', false],
      ['@scope/tool', '2.0.0', true],
      ['left-pad', '1.2.0', false],
    ],
  );
});

test('parseLockfile refuses text that is not a lockfile with a packages list', () => {
  assert.throws(() => parseLockfile('{"lockfileVersion":1,"dependencies":{}}'), /no packages list/);
  assert.throws(() => parseLockfile('not json'));
});

test('the GitHub reader sends the token, asks for the raw file, and answers null for a missing lockfile', async () => {
  const seen: { url: string; headers: Headers }[] = [];
  const github = createGithubReader({
    token: 'SECRET',
    fetchImpl: (async (url: string, init?: RequestInit) => {
      seen.push({ url, headers: new Headers(init?.headers) });
      if (url.includes('/none/')) return new Response('missing', { status: 404 });
      if (url.includes('/broken/')) return new Response('no SECRET here', { status: 500 });
      return new Response(LOCK, { status: 200 });
    }) as typeof fetch,
  });
  assert.equal(await github.readLockfile('sirloinbh/app'), LOCK);
  assert.equal(
    seen[0].url,
    'https://api.github.com/repos/sirloinbh/app/contents/package-lock.json',
  );
  assert.equal(seen[0].headers.get('authorization'), 'Bearer SECRET');
  assert.match(seen[0].headers.get('accept') ?? '', /raw/);
  assert.equal(await github.readLockfile('sirloinbh/none/x'), null);
  await assert.rejects(github.readLockfile('sirloinbh/broken/x'), (error) => {
    assert.ok(error instanceof HttpError && error.status === 500);
    assert.equal(error.message.includes('SECRET'), false);
    return true;
  });
});

test('the OSV client sends packages in batches of 1000 and maps results by position', async () => {
  const bodies: { queries: { package: { name: string; ecosystem: string }; version: string }[] }[] =
    [];
  const osv = createOsvClient({
    fetchImpl: (async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as (typeof bodies)[number];
      bodies.push(body);
      return new Response(
        JSON.stringify({
          results: body.queries.map((q) =>
            q.package.name === 'left-pad' ? { vulns: [{ id: 'GHSA-1' }, { id: 'GHSA-2' }] } : {},
          ),
        }),
        { status: 200 },
      );
    }) as typeof fetch,
  });
  const packages = Array.from({ length: 1500 }, (_, i) => ({
    name: i === 1200 ? 'left-pad' : `p${i}`,
    version: '1.0.0',
  }));
  const found = await osv.queryBatch(packages);
  assert.deepEqual(
    bodies.map((b) => b.queries.length),
    [1000, 500],
  );
  assert.equal(bodies[0].queries[0].package.ecosystem, 'npm');
  assert.deepEqual([...found.entries()], [['left-pad@1.0.0', ['GHSA-1', 'GHSA-2']]]);
});

test('the OSV client refuses an answer with a different number of results and reads vulnerability details', async () => {
  const short = createOsvClient({
    fetchImpl: (async () =>
      new Response(JSON.stringify({ results: [] }), { status: 200 })) as typeof fetch,
  });
  await assert.rejects(short.queryBatch([{ name: 'a', version: '1.0.0' }]), /different number/);
  const detail = createOsvClient({
    fetchImpl: (async () =>
      new Response(
        JSON.stringify({
          id: 'GHSA-1',
          summary: 'Prototype  pollution',
          aliases: ['CVE-2026-1111', 'OTHER-1'],
          database_specific: { severity: 'MODERATE' },
          affected: [
            {
              package: { ecosystem: 'npm', name: 'left-pad' },
              ranges: [
                { type: 'SEMVER', events: [{ introduced: '0' }, { fixed: '4.17.1' }] },
                { type: 'SEMVER', events: [{ introduced: '5.0.0' }, { fixed: '5.2.0' }] },
                { type: 'GIT', events: [{ introduced: '0' }, { fixed: 'abc123' }] },
              ],
            },
            {
              package: { ecosystem: 'PyPI', name: 'other' },
              ranges: [{ type: 'ECOSYSTEM', events: [{ fixed: '1.0.0' }] }],
            },
          ],
        }),
        { status: 200 },
      )) as typeof fetch,
  });
  assert.deepEqual(await detail.getVuln('GHSA-1'), {
    id: 'GHSA-1',
    summary: 'Prototype pollution',
    severity: 'medium',
    cveId: 'CVE-2026-1111',
    aliases: ['CVE-2026-1111', 'OTHER-1'],
    fixes: [
      { name: 'left-pad', fixed: '4.17.1' },
      { name: 'left-pad', fixed: '5.2.0' },
    ],
  });
});

test('reposFromEnv keeps valid owner/repo names and falls back to the default list', () => {
  assert.deepEqual(reposFromEnv(' sirloinbh/a , bad name,sirloinbh/b '), [
    'sirloinbh/a',
    'sirloinbh/b',
  ]);
  assert.ok(reposFromEnv('').includes('sirloinbh/news-digest'));
  assert.ok(reposFromEnv(undefined).length >= 10);
});

const job = { id: '1', queue: 'q', attempt: 1, requestId: null };
const quiet = () => undefined;
const osvNone: OsvClient = {
  queryBatch: async () => new Map(),
  getVuln: async () => assert.fail('not called'),
};

function recordingDb() {
  const queries: string[] = [];
  return {
    queries,
    db: {
      query: (text: string) => {
        queries.push(text.trim().split(/\s+/).slice(0, 3).join(' '));
        return Promise.resolve({ rows: [], rowCount: 0 });
      },
    },
  };
}

test('without the GitHub token the dependency check does nothing', async () => {
  const { db, queries } = recordingDb();
  const queue = dependencyQueue(db as never, undefined, osvNone, ['sirloinbh/a'], quiet);
  assert.equal(queue.name, 'security-dependencies');
  assert.deepEqual(await queue.handler({}, job), { skipped: 'no token' });
  assert.deepEqual(queries, []);
});

test('a repo that cannot be read is skipped, but when no repo can be read a 4xx ends the job at once', async () => {
  const { db } = recordingDb();
  const github: GithubReader = {
    readLockfile: async (repo) => {
      if (repo.endsWith('/bad')) throw new HttpError(500, 'boom');
      return LOCK;
    },
  };
  const queue = dependencyQueue(
    db as never,
    github,
    osvNone,
    ['sirloinbh/bad', 'sirloinbh/good'],
    quiet,
  );
  const result = (await queue.handler({}, job)) as { repos: number };
  assert.equal(result.repos, 1);

  const denied: GithubReader = {
    readLockfile: async () => Promise.reject(new HttpError(401, 'Bad credentials')),
  };
  await assert.rejects(
    dependencyQueue(db as never, denied, osvNone, ['sirloinbh/a'], quiet).handler({}, job),
    NonRetryable,
  );
  const busy: GithubReader = {
    readLockfile: async () => Promise.reject(new HttpError(503, 'busy')),
  };
  await assert.rejects(
    dependencyQueue(db as never, busy, osvNone, ['sirloinbh/a'], quiet).handler({}, job),
    (error) => error instanceof HttpError && !(error instanceof NonRetryable),
  );
});

// The store, the routes and the badge need PostgreSQL: CI and a local test stack set TEST_DATABASE_URL.
async function ownDatabase(t: TestContext) {
  const source = new URL(process.env.TEST_DATABASE_URL ?? '');
  const name = `deps_test_${process.pid}_${randomBytes(4).toString('hex')}`;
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
    '023_known_exploited_cves.sql',
    '010_repo_alerts.sql',
    '013_critical_notified.sql',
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

const osvWith = (ids: Record<string, string[]>): OsvClient => ({
  queryBatch: async (packages) =>
    new Map(
      packages.flatMap((p) =>
        ids[`${p.name}@${p.version}`]
          ? [[`${p.name}@${p.version}`, ids[`${p.name}@${p.version}`]] as const]
          : [],
      ),
    ),
  getVuln: async (id) => ({
    id,
    summary: `About ${id}`,
    severity: 'high',
    cveId: id === 'GHSA-1' ? 'CVE-2026-1111' : null,
    aliases: id === 'GHSA-1' ? ['CVE-2026-1111'] : [],
  }),
});

test('a fixture lockfile with a known vulnerable version marks the advisory as affecting that repo', async (t) => {
  if (!process.env.TEST_DATABASE_URL) return t.skip('TEST_DATABASE_URL is not set');
  const pool = await ownDatabase(t);
  await useDatabaseClock(t, pool);
  await saveAdvisories(pool, 'github-advisories', [
    {
      advisoryId: 'GHSA-1',
      cveId: 'CVE-2026-1111',
      title: 'left-pad flaw',
      severity: 'high',
      cvss: 7.5,
      url: 'https://example.com/1',
      publishedAt: new Date(),
      packages: [],
    },
    {
      advisoryId: 'GHSA-9',
      cveId: null,
      title: 'Unrelated',
      severity: 'low',
      cvss: 2,
      url: 'https://example.com/9',
      publishedAt: new Date(Date.now() - 1000),
      packages: [],
    },
  ]);
  const github: GithubReader = { readLockfile: async () => LOCK };
  const queue = dependencyQueue(
    pool,
    github,
    osvWith({ 'left-pad@1.3.0': ['GHSA-1'], '@scope/tool@2.0.0': ['GHSA-3'] }),
    ['sirloinbh/app'],
    quiet,
  );
  const result = (await queue.handler({}, job)) as {
    findings: number;
    added: number;
    details: number;
  };
  assert.deepEqual([result.findings, result.added, result.details], [2, 2, 2]);

  const advisories = await listAdvisories(pool, null);
  assert.deepEqual(
    advisories.map((a) => [a.advisoryId, a.affects]),
    [
      ['GHSA-1', ['sirloinbh/app']],
      ['GHSA-9', []],
    ],
  );
  const repos = await listFindingsByRepo(pool);
  assert.equal(repos.length, 1);
  assert.deepEqual(
    repos[0].findings.map((f) => [f.package, f.osvId, f.severity, f.dev, f.summary]),
    [
      ['@scope/tool', 'GHSA-3', 'high', true, 'About GHSA-3'],
      ['left-pad', 'GHSA-1', 'high', false, 'About GHSA-1'],
    ],
  );
  assert.equal(repos[0].findings[1].url, 'https://osv.dev/vulnerability/GHSA-1');
});

test('a finding that is gone from a fresh lockfile is resolved, and one in an unread repo is kept', async (t) => {
  if (!process.env.TEST_DATABASE_URL) return t.skip('TEST_DATABASE_URL is not set');
  const pool = await ownDatabase(t);
  await useDatabaseClock(t, pool);
  const finding = (repo: string, osvId: string) => ({
    repo,
    package: 'left-pad',
    version: '1.3.0',
    dev: false,
    osvId,
  });
  assert.deepEqual(
    await saveFindings(
      pool,
      [finding('a', 'GHSA-1'), finding('a', 'GHSA-2'), finding('b', 'GHSA-1')],
      ['a', 'b'],
      new Date(0),
    ),
    { added: 3, resolved: 0 },
  );
  await pool.query("UPDATE dependency_findings SET last_seen_at = now() - interval '1 day'");
  // Run 2 reads only repo a, and GHSA-2 is gone from it.
  assert.deepEqual(
    await saveFindings(pool, [finding('a', 'GHSA-1')], ['a'], new Date(Date.now() - 1000)),
    { added: 0, resolved: 1 },
  );
  const open = await pool.query(
    'SELECT repo, osv_id FROM dependency_findings WHERE resolved_at IS NULL ORDER BY repo, osv_id',
  );
  assert.deepEqual(open.rows, [
    { repo: 'a', osv_id: 'GHSA-1' },
    { repo: 'b', osv_id: 'GHSA-1' },
  ]);
  // GHSA-2 comes back: it opens again.
  await saveFindings(pool, [finding('a', 'GHSA-2')], ['a'], new Date(Date.now() - 1000));
  assert.equal(
    (await pool.query('SELECT 1 FROM dependency_findings WHERE resolved_at IS NULL')).rowCount,
    3,
  );
});

test('the dependencies route lists open findings by repo', async (t) => {
  if (!process.env.TEST_DATABASE_URL) return t.skip('TEST_DATABASE_URL is not set');
  const pool = await ownDatabase(t);
  await saveFindings(
    pool,
    [{ repo: 'sirloinbh/app', package: 'x', version: '1.0.0', dev: false, osvId: 'GHSA-1' }],
    ['sirloinbh/app'],
    new Date(0),
  );
  const server = await listen(createApp(pool));
  t.after(() => void server.close());
  const res = await fetch(
    `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/security/dependencies`,
  );
  const body = (await res.json()) as {
    repos: { repo: string; findings: { severity: string }[] }[];
  };
  assert.equal(res.status, 200);
  assert.equal(body.repos[0].repo, 'sirloinbh/app');
  assert.equal(body.repos[0].findings[0].severity, 'unknown');
});

test('the dependency check is recorded and returned with the findings and the critical list', async (t) => {
  if (!process.env.TEST_DATABASE_URL) return t.skip('TEST_DATABASE_URL is not set');
  const pool = await ownDatabase(t);
  const server = await listen(createApp(pool));
  t.after(() => void server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/security`;
  const checkOf = async () =>
    ((await (await fetch(`${base}/dependencies`)).json()) as { check: CheckState }).check;
  assert.deepEqual(await checkOf(), { lastSuccessAt: null, unreadRepos: [] });
  const github: GithubReader = {
    readLockfile: async (repo) => {
      if (repo.endsWith('/bad')) throw new HttpError(500, 'boom');
      return LOCK;
    },
  };
  const repos = ['sirloinbh/bad', 'sirloinbh/good'];
  await dependencyQueue(pool, github, osvWith({}), repos, quiet).handler({}, job);
  const check = await checkOf();
  assert.ok(check.lastSuccessAt);
  assert.deepEqual(check.unreadRepos, ['sirloinbh/bad']);
});
