import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';

import { Pool } from 'pg';

import { createApp } from '../src/app.js';
import { saveItems } from '../src/collect/store.js';
import type { Http, HttpResponse } from '../src/collect/types.js';
import { cisaKevAdvisories } from '../src/security-feeds/cisa-kev-advisories.js';
import { githubAdvisories } from '../src/security-feeds/github-advisories.js';
import { bleepingComputer, theHackerNews } from '../src/security-feeds/news.js';
import { advisoryQueue } from '../src/security-feeds/queue.js';
import {
  extractCveIds,
  normalizeCveId,
  normalizeSeverity,
  severityFromScore,
} from '../src/security-feeds/severity.js';
import {
  listAdvisories,
  listSecurityNews,
  saveAdvisories,
  saveExploitedCves,
} from '../src/security-feeds/store.js';
import type { Advisory } from '../src/security-feeds/types.js';
import { HttpError } from '../src/standard/http.js';
import { NonRetryable } from '../src/standard/jobs.js';
import { listen } from './listen.js';

// Security feeds (#21). Every answer here is a made-up fixture: CI makes no network calls.

const ok = (body: unknown, extra: Partial<HttpResponse> = {}): HttpResponse => ({
  status: 200,
  body: typeof body === 'string' ? body : JSON.stringify(body),
  etag: null,
  lastModified: null,
  ...extra,
});
const one = (response: HttpResponse | Error): Http => ({
  get: () => (response instanceof Error ? Promise.reject(response) : Promise.resolve(response)),
});
const none = { etag: null, lastModified: null };
const job = { id: '1', queue: 'q', attempt: 1, requestId: null };
const quiet = () => undefined;

test('severity names from every source become one scale, with the score as a fallback', () => {
  assert.equal(normalizeSeverity('CRITICAL'), 'critical');
  assert.equal(normalizeSeverity('Moderate'), 'medium');
  assert.equal(normalizeSeverity('important'), 'high');
  assert.equal(normalizeSeverity('low'), 'low');
  assert.equal(normalizeSeverity('weird', 9.8), 'critical');
  assert.equal(normalizeSeverity(null, 7.5), 'high');
  assert.equal(normalizeSeverity(undefined), 'unknown');
  assert.equal(severityFromScore(0), 'unknown');
  assert.equal(severityFromScore(4), 'medium');
  assert.equal(severityFromScore(3.9), 'low');
});

test('CVE ids are found in text and normalized to upper case', () => {
  assert.deepEqual(extractCveIds('cve-2026-12345 and CVE-2026-0001, again CVE-2026-12345'), [
    'CVE-2026-12345',
    'CVE-2026-0001',
  ]);
  assert.deepEqual(extractCveIds('no ids, CVE-26-1 is too short'), []);
  assert.equal(normalizeCveId(' cve-2026-12345 '), 'CVE-2026-12345');
  assert.equal(normalizeCveId('CVE-2026-12345 and more'), null);
  assert.equal(normalizeCveId(null), null);
});

const GITHUB = [
  {
    ghsa_id: 'GHSA-aaaa-bbbb-cccc',
    cve_id: 'cve-2026-1111',
    html_url: 'https://github.com/advisories/GHSA-aaaa-bbbb-cccc',
    summary: 'Prototype pollution\n in   left-pad ',
    severity: 'high',
    published_at: '2026-12-01T10:00:00Z',
    cvss: { score: 7.5 },
    vulnerabilities: [
      {
        package: { ecosystem: 'npm', name: 'left-pad' },
        vulnerable_version_range: '< 1.3.1',
        first_patched_version: '1.3.1',
      },
      { package: null },
    ],
  },
  {
    ghsa_id: 'GHSA-dddd-eeee-ffff',
    cve_id: null,
    html_url: 'javascript:alert(1)',
    summary: 'Bad link',
    severity: 'low',
  },
  {
    ghsa_id: 'GHSA-gggg-hhhh-iiii',
    html_url: 'https://github.com/advisories/GHSA-gggg-hhhh-iiii',
    summary: 'No severity name, score only',
    severity: null,
    cvss: { score: 9.8 },
  },
];

test('the GitHub adapter normalizes severity and CVE ids, keeps the packages and skips a bad link', async () => {
  const result = await githubAdvisories.fetch(one(ok(GITHUB, { etag: '"e1"' })), none);
  assert.equal(result.notModified, false);
  if (result.notModified) return;
  assert.equal(result.etag, '"e1"');
  assert.equal(result.advisories.length, 2);
  const [first, second] = result.advisories;
  assert.equal(first.advisoryId, 'GHSA-aaaa-bbbb-cccc');
  assert.equal(first.cveId, 'CVE-2026-1111');
  assert.equal(first.title, 'Prototype pollution in left-pad');
  assert.equal(first.severity, 'high');
  assert.deepEqual(first.packages, [
    { ecosystem: 'npm', name: 'left-pad', range: '< 1.3.1', fixed: '1.3.1' },
  ]);
  assert.equal(second.severity, 'critical');
  assert.equal(second.cveId, null);
});

test('the CISA adapter makes advisories with the CVE as id, newest first, severity unknown', async () => {
  const result = await cisaKevAdvisories.fetch(
    one(
      ok({
        vulnerabilities: [
          { cveID: 'CVE-2026-0001', vulnerabilityName: 'Old bug', dateAdded: '2026-01-02' },
          {
            cveID: 'CVE-2026-0002',
            vendorProject: 'Acme',
            product: 'Router',
            dateAdded: '2026-11-30',
          },
          { cveID: 'not a cve', vulnerabilityName: 'Skipped' },
        ],
      }),
    ),
    none,
  );
  assert.equal(result.notModified, false);
  if (result.notModified) return;
  assert.deepEqual(
    result.advisories.map((a) => [a.advisoryId, a.severity, a.title]),
    [
      ['CVE-2026-0002', 'unknown', 'CVE-2026-0002: Acme Router'],
      ['CVE-2026-0001', 'unknown', 'CVE-2026-0001: Old bug'],
    ],
  );
});

// 150 entries, one a day: CVE-2026-10000 is the oldest and far outside the newest 100.
const BIG_CATALOG = {
  vulnerabilities: Array.from({ length: 150 }, (_, i) => ({
    cveID: `CVE-2026-${10_000 + i}`,
    dateAdded: new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10),
  })),
};

test('the CISA adapter keeps 100 advisories and gives every CVE id of the list', async () => {
  const result = await cisaKevAdvisories.fetch(one(ok(BIG_CATALOG)), none);
  assert.equal(result.notModified, false);
  if (result.notModified) return;
  assert.equal(result.advisories.length, 100);
  assert.ok(!result.advisories.some((a) => a.cveId === 'CVE-2026-10000'));
  assert.equal(result.exploitedCves?.length, 150);
  assert.ok(result.exploitedCves?.includes('CVE-2026-10000'));
});

test('while no exploited CVE is stored, the CISA job asks without the stored ETag', async () => {
  for (const [stored, expected] of [
    [0, null],
    [1, '"kept"'],
  ] as const) {
    const db = {
      query: (text: string) => {
        const rows = text.includes('FROM known_exploited_cves')
          ? Array.from({ length: stored }, () => ({}))
          : text.startsWith('SELECT etag')
            ? [{ etag: '"kept"', last_modified: null }]
            : [];
        return Promise.resolve({ rows, rowCount: 0 });
      },
    };
    const sent: (string | null)[] = [];
    const http: Http = {
      get: (_url, conditional) => {
        sent.push(conditional?.etag ?? null);
        return Promise.resolve(ok('', { status: 304 }));
      },
    };
    await advisoryQueue(db as never, cisaKevAdvisories, http, quiet).handler({}, job);
    assert.deepEqual(sent, [expected]);
  }
});

test('both advisory adapters report a 304 as not modified', async () => {
  for (const adapter of [githubAdvisories, cisaKevAdvisories]) {
    assert.deepEqual(
      await adapter.fetch(one(ok('', { status: 304 })), { etag: '"a"', lastModified: null }),
      {
        notModified: true,
      },
    );
  }
});

const RSS = `<?xml version="1.0"?><rss version="2.0"><channel><title>News</title>
<item><title>Critical flaw CVE-2026-7777 exploited</title><link>https://news.example/a?utm_source=x</link>
<pubDate>Wed, 02 Dec 2026 09:00:00 GMT</pubDate><description>Body that is not kept</description></item></channel></rss>`;

test('the security news adapters store articles tagged security with the source name', async () => {
  for (const [adapter, tag] of [
    [theHackerNews, 'the-hacker-news'],
    [bleepingComputer, 'bleepingcomputer'],
  ] as const) {
    const result = await adapter.fetch(one(ok(RSS)), none);
    assert.equal(result.notModified, false);
    if (result.notModified) return;
    assert.equal(result.items[0].url, 'https://news.example/a');
    assert.deepEqual(result.items[0].tags, ['security', tag]);
  }
});

// A recording stand-in for the database, to test the job without PostgreSQL.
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

test('the job makes the source row before it stores advisories, so the first run needs no retry', async () => {
  const { db, queries } = recordingDb();
  const queue = advisoryQueue(db as never, githubAdvisories, one(ok(GITHUB)), quiet);
  assert.equal(queue.name, 'security-github-advisories');
  await queue.handler({}, job);
  const source = queries.indexOf('INSERT INTO sources');
  const advisories = queries.indexOf('INSERT INTO security_advisories');
  assert.ok(source >= 0 && advisories > source);
});

test('a 4xx ends the advisory job at once, a 5xx or a 429 stays retryable', async () => {
  const { db } = recordingDb();
  const fails = (status: number) =>
    advisoryQueue(db as never, cisaKevAdvisories, one(new HttpError(status, 'no')), quiet).handler(
      {},
      job,
    );
  await assert.rejects(fails(403), NonRetryable);
  for (const status of [500, 429]) {
    await assert.rejects(
      fails(status),
      (error) => error instanceof HttpError && !(error instanceof NonRetryable),
    );
  }
});

// The store and the routes need PostgreSQL: CI and a local test stack set TEST_DATABASE_URL.
async function ownDatabase(t: TestContext) {
  const source = new URL(process.env.TEST_DATABASE_URL ?? '');
  const name = `security_test_${process.pid}_${randomBytes(4).toString('hex')}`;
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
    '027_articles_per_source.sql',
    '008_security_advisories.sql',
    '009_dependency_findings.sql',
    '023_known_exploited_cves.sql',
  ]) {
    await pool.query(
      readFileSync(join(import.meta.dirname, '../../database/migrations', file), 'utf8'),
    );
  }
  await pool.query(
    `INSERT INTO sources (id, name) VALUES ('github-advisories', 'GitHub Advisory Database'),
       ('cisa-kev-advisories', 'CISA KEV'), ('the-hacker-news', 'The Hacker News'), ('hacker-news', 'Hacker News')`,
  );
  return pool;
}

const advisory = (over: Partial<Advisory>): Advisory => ({
  advisoryId: 'GHSA-1',
  cveId: null,
  title: 'An advisory',
  severity: 'high',
  cvss: 7.5,
  url: 'https://example.com/a',
  publishedAt: new Date('2026-12-01T00:00:00Z'),
  packages: [],
  ...over,
});

test('advisories are stored once, refreshed, filtered by severity and marked exploited by the CISA list', async (t) => {
  if (!process.env.TEST_DATABASE_URL) return t.skip('TEST_DATABASE_URL is not set');
  const pool = await ownDatabase(t);
  const batch = [
    advisory({ advisoryId: 'GHSA-1', cveId: 'CVE-2026-0001', severity: 'critical', cvss: 9.8 }),
    advisory({
      advisoryId: 'GHSA-2',
      severity: 'low',
      cvss: 2,
      publishedAt: new Date('2026-11-01T00:00:00Z'),
    }),
    advisory({ advisoryId: 'GHSA-1', title: 'duplicate in the same batch' }),
  ];
  assert.equal(await saveAdvisories(pool, 'github-advisories', batch), 2);
  assert.equal(await saveAdvisories(pool, 'github-advisories', batch), 0);
  await saveAdvisories(pool, 'github-advisories', [
    advisory({
      advisoryId: 'GHSA-2',
      severity: 'medium',
      cvss: 5,
      publishedAt: new Date('2026-11-01T00:00:00Z'),
    }),
  ]);
  await saveAdvisories(pool, 'cisa-kev-advisories', [
    advisory({
      advisoryId: 'CVE-2026-0001',
      cveId: 'CVE-2026-0001',
      severity: 'unknown',
      cvss: null,
      publishedAt: new Date('2026-10-01T00:00:00Z'),
    }),
  ]);
  await saveExploitedCves(pool, ['CVE-2026-0001']);
  const all = await listAdvisories(pool, null);
  assert.deepEqual(
    all.map((a) => [a.advisoryId, a.severity, a.exploited]),
    [
      ['GHSA-1', 'critical', true],
      ['GHSA-2', 'medium', false],
      ['CVE-2026-0001', 'unknown', true],
    ],
  );
  assert.equal(all[0].cvss, 9.8);
  assert.deepEqual(
    (await listAdvisories(pool, 'medium')).map((a) => a.advisoryId),
    ['GHSA-2'],
  );
});

test('the security news list holds only the security sources, with CVE ids found in the title', async (t) => {
  if (!process.env.TEST_DATABASE_URL) return t.skip('TEST_DATABASE_URL is not set');
  const pool = await ownDatabase(t);
  const item = (url: string, title: string) => ({
    url,
    title,
    author: null,
    publishedAt: null,
    score: null,
    comments: null,
    tags: [],
  });
  await saveItems(pool, 'the-hacker-news', [
    item('https://n.example/1', 'Flaw CVE-2026-7777 exploited'),
  ]);
  await saveItems(pool, 'hacker-news', [item('https://n.example/2', 'Not a security source')]);
  const news = await listSecurityNews(pool);
  assert.equal(news.length, 1);
  assert.deepEqual(news[0].cveIds, ['CVE-2026-7777']);
  assert.equal(news[0].source, 'The Hacker News');
});

test('the security routes validate the severity filter', async (t) => {
  if (!process.env.TEST_DATABASE_URL) return t.skip('TEST_DATABASE_URL is not set');
  const pool = await ownDatabase(t);
  await saveAdvisories(pool, 'github-advisories', [advisory({})]);
  const server = await listen(createApp(pool));
  t.after(() => void server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const get = async (path: string) => {
    const res = await fetch(base + path);
    return { status: res.status, body: (await res.json()) as Record<string, unknown[]> };
  };
  assert.equal((await get('/api/security/advisories')).body.advisories.length, 1);
  assert.equal((await get('/api/security/advisories?severity=low')).body.advisories.length, 0);
  assert.equal((await get('/api/security/advisories?severity=nope')).status, 400);
  assert.deepEqual((await get('/api/security/news')).body.news, []);
});
