import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';

import { Pool } from 'pg';

import {
  createStarHistory,
  githubRising,
  type StarHistory,
} from '../src/collect/sources/github-rising.js';
import type { Http } from '../src/collect/types.js';

// Rising GitHub repositories (#12). Every answer is a made-up fixture: CI makes no network calls.

const NOW = new Date('2026-12-03T00:00:00Z');
const repo = (name: string, stars: number, created: string, extra: object = {}) => ({
  full_name: name,
  html_url: `https://github.com/${name}`,
  description: `About ${name}`,
  stargazers_count: stars,
  created_at: created,
  pushed_at: '2026-12-02T00:00:00Z',
  topics: ['typescript', 'react'],
  owner: { login: name.split('/')[0] },
  ...extra,
});
// Every search answers with the same two repositories, so the run has to merge duplicates.
const SEARCH = {
  items: [
    repo('new/fresh', 300, '2026-11-28T00:00:00Z'),
    repo('old/known', 5000, '2020-01-01T00:00:00Z'),
    repo('old/quiet', 900, '2019-01-01T00:00:00Z'),
    repo('new/small', 4, '2026-12-01T00:00:00Z'),
  ],
};
const memory = (baselines: Record<string, number>) => {
  const recorded: { name: string; stars: number }[][] = [];
  const history: StarHistory = {
    baselines: (names) =>
      Promise.resolve(new Map(names.filter((n) => n in baselines).map((n) => [n, baselines[n]]))),
    record: (counts) => {
      recorded.push(counts);
      return Promise.resolve();
    },
  };
  return { history, recorded };
};
const searchHttp = (calls: { url: string; headers?: Record<string, string> }[] = []): Http => ({
  get: (url, _conditional, headers) => {
    calls.push({ url, headers });
    return Promise.resolve({
      status: 200,
      body: JSON.stringify(SEARCH),
      etag: null,
      lastModified: null,
    });
  },
});

test('rising repositories are ranked by the gain since last week, and a new one counts all its stars', async () => {
  const { history, recorded } = memory({ 'old/known': 4700, 'old/quiet': 895 });
  const calls: { url: string; headers?: Record<string, string> }[] = [];
  const adapter = githubRising({ token: 'SECRET', history, now: () => NOW });
  const result = await adapter.fetch(searchHttp(calls), { etag: null, lastModified: null });
  assert.equal(result.notModified, false);
  if (result.notModified) return;
  // fresh: 300 (new, no history); known: +300; quiet: +5 (below the minimum); small: 4 (below the minimum).
  assert.deepEqual(
    result.items.map((i) => [i.url, i.score]),
    [
      ['https://github.com/new/fresh', 300],
      ['https://github.com/old/known', 300],
    ],
  );
  assert.equal(result.items[0].title, 'new/fresh: About new/fresh');
  assert.equal(result.items[0].author, 'new');
  assert.equal(result.items[0].publishedAt?.getTime(), NOW.getTime());
  assert.deepEqual(result.items[0].tags, ['github', 'typescript', 'react']);
  // Every repository seen is recorded, rising or not.
  assert.deepEqual(recorded[0].map((c) => c.name).sort(), [
    'new/fresh',
    'new/small',
    'old/known',
    'old/quiet',
  ]);
  // Four stack topics, two searches each, with the token in the header only.
  assert.equal(calls.length, 8);
  assert.ok(calls.every((c) => c.headers?.authorization === 'Bearer SECRET'));
  assert.ok(calls.every((c) => !c.url.includes('SECRET')));
  const topics = calls.map((c) => decodeURIComponent(c.url).match(/topic:(\w+)/)?.[1]);
  assert.deepEqual([...new Set(topics)], ['typescript', 'react', 'nodejs', 'postgresql']);
  assert.match(decodeURIComponent(calls[0].url), /created:>2026-11-19/);
});

test('an old repository with no baseline shows nothing yet, and no token sends no authorization', async () => {
  const { history } = memory({});
  const calls: { url: string; headers?: Record<string, string> }[] = [];
  const result = await githubRising({ history, now: () => NOW }).fetch(searchHttp(calls), {
    etag: null,
    lastModified: null,
  });
  if (result.notModified) return;
  assert.deepEqual(
    result.items.map((i) => i.url),
    ['https://github.com/new/fresh'],
  );
  assert.ok(calls.every((c) => c.headers?.authorization === undefined));
});

test('an answer that is not a search result is an error', async () => {
  const http: Http = {
    get: () =>
      Promise.resolve({ status: 200, body: '{"message":"x"}', etag: null, lastModified: null }),
  };
  await assert.rejects(() =>
    githubRising({ history: memory({}).history }).fetch(http, { etag: null, lastModified: null }),
  );
});

async function ownDatabase(t: TestContext) {
  const source = new URL(process.env.TEST_DATABASE_URL ?? '');
  const name = `stars_test_${process.pid}_${randomBytes(4).toString('hex')}`;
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
  await pool.query(
    readFileSync(join(import.meta.dirname, '../../database/migrations/016_repo_stars.sql'), 'utf8'),
  );
  return pool;
}

test('the star history keeps one row a day, finds the baseline 6 to 14 days back and drops old rows', async (t) => {
  if (!process.env.TEST_DATABASE_URL) return t.skip('TEST_DATABASE_URL is not set');
  const pool = await ownDatabase(t);
  const history = createStarHistory(pool);
  const today = "(now() AT TIME ZONE 'Asia/Seoul')::date";
  await pool.query(
    `INSERT INTO repo_stars (full_name, day, stars) VALUES
       ('a/a', ${today} - 2, 150), ('a/a', ${today} - 7, 100), ('a/a', ${today} - 10, 90),
       ('b/b', ${today} - 3, 50), ('c/c', ${today} - 40, 10)`,
  );
  // The newest snapshot that is at least 6 days old; b/b has only a recent one.
  assert.deepEqual([...(await history.baselines(['a/a', 'b/b', 'c/c']))], [['a/a', 100]]);
  await history.record([{ name: 'a/a', stars: 160 }]);
  await history.record([{ name: 'a/a', stars: 170 }]);
  const rows = await pool.query(
    `SELECT stars FROM repo_stars WHERE full_name = 'a/a' AND day = ${today}`,
  );
  assert.deepEqual(rows.rows, [{ stars: 170 }]);
  // The 40 day old row was dropped by `record`.
  assert.equal((await pool.query("SELECT 1 FROM repo_stars WHERE full_name = 'c/c'")).rowCount, 0);
});
