import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';

import { Pool } from 'pg';

import { topStories } from '../src/briefing/store.js';
import {
  createHoldingsClient,
  holdingsQueue,
  readHeldWords,
  saveHoldings,
} from '../src/economy/holdings.js';
import { listFeed } from '../src/feed/store.js';
import { HttpError } from '../src/standard/http.js';
import { NonRetryable } from '../src/standard/jobs.js';

// The securities I hold in mock-trading (#31). Every answer is a made-up fixture: CI makes no network calls.

const quiet = () => undefined;
const job = { id: '1', queue: 'q', attempt: 1, requestId: null };
const answering = (
  status: number,
  body: unknown,
  seen: { url?: string; init?: RequestInit } = {},
) =>
  ((url: string, init: RequestInit) => {
    seen.url = url;
    seen.init = init;
    return Promise.resolve(new Response(JSON.stringify(body), { status }));
  }) as unknown as typeof fetch;

test('the client calls the read tool with the token in the header and accepts both answer shapes', async () => {
  const seen: { url?: string; init?: RequestInit } = {};
  const rows = [
    { symbol: '005930', name: '삼성전자' },
    { ticker: 'AAPL', name: 'Apple Inc' },
    { symbol: '005930', name: 'duplicate' },
    { name: 'No symbol' },
  ];
  const client = createHoldingsClient({
    url: 'http://shared-ai-api:3111/',
    token: 'TOKEN',
    fetchImpl: answering(200, { result: { result: rows } }, seen),
  });
  assert.deepEqual(await client.list(), [
    { symbol: '005930', name: 'duplicate' },
    { symbol: 'AAPL', name: 'Apple Inc' },
  ]);
  assert.equal(seen.url, 'http://shared-ai-api:3111/api/service/tools/mock_trading__list_holdings');
  assert.equal((seen.init?.headers as Record<string, string>).authorization, 'Bearer TOKEN');
  assert.ok(!String(seen.init?.body).includes('TOKEN'));
  assert.deepEqual(JSON.parse(String(seen.init?.body)), {
    input: { limit: 200 },
    actingUser: 'system',
  });
  const flat = createHoldingsClient({
    url: 'http://x',
    token: 't',
    fetchImpl: answering(200, { result: rows.slice(0, 1) }),
  });
  assert.equal((await flat.list()).length, 1);
});

test('a missing tool keeps the stored holdings, a final 4xx ends the job, other errors retry', async () => {
  const failing = (status: number) =>
    createHoldingsClient({ url: 'http://x', token: 't', fetchImpl: answering(status, {}) });
  const logs: string[] = [];
  const log = (entry: Record<string, unknown>) => void logs.push(String(entry.event));
  // The db is never touched on these paths.
  const db = { query: () => Promise.reject(new Error('must not be called')) } as never;
  assert.deepEqual(await holdingsQueue(db, failing(404), log).handler({}, job), {
    skipped: 'tool unavailable',
  });
  assert.deepEqual(await holdingsQueue(db, failing(403), log).handler({}, job), {
    skipped: 'tool unavailable',
  });
  assert.deepEqual(logs, ['holdings_tool_unavailable', 'holdings_tool_unavailable']);
  await assert.rejects(holdingsQueue(db, failing(400), quiet).handler({}, job), NonRetryable);
  await assert.rejects(holdingsQueue(db, failing(502), quiet).handler({}, job), HttpError);
  assert.deepEqual(await holdingsQueue(db, undefined, quiet).handler({}, job), {
    skipped: 'no client',
  });
});

async function ownDatabase(t: TestContext) {
  const source = new URL(process.env.TEST_DATABASE_URL ?? '');
  const name = `held_test_${process.pid}_${randomBytes(4).toString('hex')}`;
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
    '004_stories.sql',
    '011_summaries.sql',
    '014_story_state.sql',
    '017_feed_settings.sql',
    '019_held_securities.sql',
  ]) {
    await pool.query(
      readFileSync(join(import.meta.dirname, '../../database/migrations', file), 'utf8'),
    );
  }
  await pool.query("INSERT INTO sources (id, name) VALUES ('hankyung-economy', 'Hankyung')");
  return pool;
}

async function addStory(pool: Pool, n: number, title: string, hot: number) {
  const story = await pool.query<{ id: number }>(
    'INSERT INTO stories (title, url, hot_score) VALUES ($1, $2, $3) RETURNING id',
    [title, `https://a.example/${n}`, hot],
  );
  await pool.query(
    "INSERT INTO articles (source_id, url, url_key, title, story_id) VALUES ('hankyung-economy', $1, $2, $3, $4)",
    [`https://a.example/${n}`, `a.example/${n}`, title, story.rows[0].id],
  );
}

test('holdings are replaced on each run and turned into plain keywords', async (t) => {
  if (!process.env.TEST_DATABASE_URL) return t.skip('TEST_DATABASE_URL is not set');
  const pool = await ownDatabase(t);
  await saveHoldings(pool, [
    { symbol: '005930', name: '삼성전자' },
    { symbol: 'BRK-B', name: 'Berkshire (Class B); A' },
  ]);
  assert.deepEqual((await readHeldWords(pool)).sort(), [
    '005930',
    'BRK-B',
    'Berkshire Class B A',
    '삼성전자',
  ]);
  await saveHoldings(pool, [{ symbol: '005930', name: '삼성전자' }]);
  assert.deepEqual((await readHeldWords(pool)).sort(), ['005930', '삼성전자']);
  await saveHoldings(pool, []);
  assert.deepEqual(await readHeldWords(pool), []);
});

test('Economy stories that name a holding get the flag and rank first; other tabs never do', async (t) => {
  if (!process.env.TEST_DATABASE_URL) return t.skip('TEST_DATABASE_URL is not set');
  const pool = await ownDatabase(t);
  await addStory(pool, 1, '코스피 급락, 외국인 매도', 9);
  await addStory(pool, 2, '삼성전자 3분기 실적 발표', 6);
  await addStory(pool, 3, 'AAPL beats estimates', 4);
  const query = {
    topic: 'economy' as const,
    q: '',
    bookmarked: false,
    unread: false,
    limit: 10,
    offset: 0,
  };
  // No holdings yet: plain hotness order, no flags.
  let items = await listFeed(pool, query);
  assert.deepEqual(
    items.map((i) => [i.title, i.held]),
    [
      ['코스피 급락, 외국인 매도', false],
      ['삼성전자 3분기 실적 발표', false],
      ['AAPL beats estimates', false],
    ],
  );
  await saveHoldings(pool, [
    { symbol: '005930', name: '삼성전자' },
    { symbol: 'AAPL', name: 'Apple Inc' },
  ]);
  items = await listFeed(pool, query);
  assert.deepEqual(
    items.map((i) => [i.title, i.held]),
    [
      ['삼성전자 3분기 실적 발표', true],
      ['AAPL beats estimates', true],
      ['코스피 급락, 외국인 매도', false],
    ],
  );
});

test('an old held story loses its place at the top and stays out of a briefing that has fresh stories', async (t) => {
  if (!process.env.TEST_DATABASE_URL) return t.skip('TEST_DATABASE_URL is not set');
  const pool = await ownDatabase(t);
  await saveHoldings(pool, [{ symbol: '005930', name: '삼성전자' }]);
  await addStory(pool, 1, '삼성전자 지난주 실적 발표', 0.1);
  await addStory(pool, 2, '코스피 급락, 외국인 매도', 0.5);
  await addStory(pool, 3, '삼성전자 신제품 공개', 0.2);
  const age = (title: string, interval: string) =>
    pool.query('UPDATE stories SET published_at = now() - $2::interval WHERE title LIKE $1', [
      title,
      interval,
    ]);
  await age('%지난주%', '6 days');
  await age('코스피%', '1 hour');
  await age('%신제품%', '47 hours');
  const query = {
    topic: 'economy' as const,
    q: '',
    bookmarked: false,
    unread: false,
    limit: 10,
    offset: 0,
  };
  assert.deepEqual(
    (await listFeed(pool, query)).map((item) => [item.title, item.held]),
    [
      ['삼성전자 신제품 공개', true],
      ['코스피 급락, 외국인 매도', false],
      ['삼성전자 지난주 실적 발표', true],
    ],
  );
  const economy = async () => (await topStories(pool)).economy.map((story) => story.title);
  assert.deepEqual(await economy(), ['삼성전자 신제품 공개', '코스피 급락, 외국인 매도']);
  // With nothing fresh the briefing shows what there is, hottest first.
  await pool.query("UPDATE stories SET published_at = now() - interval '6 days'");
  assert.deepEqual(await economy(), [
    '코스피 급락, 외국인 매도',
    '삼성전자 신제품 공개',
    '삼성전자 지난주 실적 발표',
  ]);
});
