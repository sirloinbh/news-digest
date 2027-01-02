import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';

import { Pool } from 'pg';

import { pickStories } from '../src/ai/morning-brief.js';
import { summarizeTop } from '../src/ai/summaries.js';
import { makeBriefing, readBriefing } from '../src/briefing/store.js';
import { collectQueue } from '../src/collect/queue.js';
import {
  AI_BLOCKED_SOURCES,
  ECONOMY_FEEDS,
  ECONOMY_SOURCES,
  MARKET_KEYWORDS,
  naverNews,
  plainTitle,
} from '../src/collect/sources/economy-news.js';
import { saveItems } from '../src/collect/store.js';
import { refreshStories } from '../src/collect/stories.js';
import type { Http } from '../src/collect/types.js';
import { listFeed } from '../src/feed/store.js';

// Korean market news (#28). Every response is a made-up fixture: CI makes no network calls.

const none = { etag: null, lastModified: null };
const quiet = () => undefined;
const job = { id: '1', queue: 'q', attempt: 1, requestId: null };

const YONHAP = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel><title>연합뉴스</title>
  <item>
    <title><![CDATA[코스피 장 초반 상승 [분석+]]]></title>
    <link><![CDATA[https://www.yna.co.kr/view/AKR20261203000100002]]></link>
    <pubDate>Fri, 04 Dec 2026 07:00:16 +0900</pubDate>
    <description><![CDATA[FULL TEXT THAT MUST NOT BE KEPT]]></description>
  </item>
</channel></rss>`;

test('the Yonhap and Maeil feeds give title, link and date tagged economy, and no body', async () => {
  assert.deepEqual(
    ECONOMY_FEEDS.map((feed) => feed.id),
    ['yonhap-economy', 'yonhap-market', 'maeil-economy', 'maeil-stock'],
  );
  const feed = ECONOMY_FEEDS[0];
  const http: Http = {
    get: () => Promise.resolve({ status: 200, body: YONHAP, etag: '"e"', lastModified: null }),
  };
  const result = await feed.fetch(http, none);
  assert.equal(result.notModified, false);
  if (result.notModified) return;
  assert.equal(result.etag, '"e"');
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].title, '코스피 장 초반 상승 [분석+]');
  assert.equal(result.items[0].url, 'https://www.yna.co.kr/view/AKR20261203000100002');
  assert.deepEqual(result.items[0].tags, ['economy']);
  assert.ok(!JSON.stringify(result.items[0]).includes('FULL TEXT'));
  const again = await feed.fetch(
    { get: () => Promise.resolve({ status: 304, body: '', etag: null, lastModified: null }) },
    none,
  );
  assert.deepEqual(again, { notModified: true });
});

test('every economy source is listed under the economy topic, and Naver and Yonhap are blocked for AI', () => {
  for (const feed of ECONOMY_FEEDS) assert.ok(ECONOMY_SOURCES.includes(feed.id));
  assert.ok(ECONOMY_SOURCES.includes('naver-news'));
  assert.deepEqual(AI_BLOCKED_SOURCES, ['naver-news', 'yonhap-economy', 'yonhap-market']);
});

test('plainTitle removes the query tags and decodes the entities once', () => {
  assert.equal(plainTitle('<b>증시</b> &quot;급등&quot; &amp;lt;'), '증시 "급등" &lt;');
  assert.equal(plainTitle('<<b>script>x'), 'script>x');
});

const naverBody = (items: object[]) => JSON.stringify({ items });

test('Naver: one request per keyword with the keys in headers, original links, deduplicated, no description', async () => {
  const calls: { url: string; headers?: Record<string, string> }[] = [];
  const http: Http = {
    get(url, _conditional, headers) {
      calls.push({ url, headers });
      return Promise.resolve({
        status: 200,
        etag: null,
        lastModified: null,
        body: naverBody([
          {
            title: '<b>증시</b> 마감',
            originallink: 'https://news.example/a?utm_source=x',
            link: 'https://n.news.naver.com/a',
            description: 'DESCRIPTION THAT MUST NOT BE KEPT',
            pubDate: 'Fri, 04 Dec 2026 09:00:00 +0900',
          },
          { title: 'No links', pubDate: 'Fri, 04 Dec 2026 09:00:00 +0900' },
          { title: 'Naver link only', link: 'https://n.news.naver.com/b', pubDate: 'bad date' },
        ]),
      });
    },
  };
  const adapter = naverNews({ clientId: 'ID', clientSecret: 'SECRET' });
  assert.equal(adapter.retentionDays, 14);
  const result = await adapter.fetch(http, none);
  assert.equal(calls.length, MARKET_KEYWORDS.length);
  assert.ok(calls.every((c) => c.headers?.['X-NCP-APIGW-API-KEY-ID'] === 'ID'));
  assert.ok(calls.every((c) => c.headers?.['X-NCP-APIGW-API-KEY'] === 'SECRET'));
  assert.ok(
    calls.every((c) => c.url.startsWith('https://naverapihub.apigw.ntruss.com/search/v1/news?')),
  );
  assert.ok(calls.every((c) => !c.url.includes('SECRET')));
  assert.ok(calls.every((c) => new URL(c.url).searchParams.get('format') === 'json'));
  assert.ok(
    calls.every((c) => !c.headers?.['X-Naver-Client-Id'] && !c.headers?.['X-Naver-Client-Secret']),
  );
  assert.equal(result.notModified, false);
  if (result.notModified) return;
  // The same two items come back for every keyword and are kept once.
  assert.equal(result.items.length, 2);
  assert.equal(result.items[0].title, '증시 마감');
  assert.equal(result.items[0].url, 'https://news.example/a?utm_source=x');
  assert.equal(result.items[0].publishedAt?.toISOString(), '2026-12-04T00:00:00.000Z');
  assert.equal(result.items[1].url, 'https://n.news.naver.com/b');
  assert.equal(result.items[1].publishedAt, null);
  assert.ok(!JSON.stringify(result.items).includes('DESCRIPTION'));
});

test('Naver: a body of the wrong shape is an error, not an empty day', async () => {
  const http: Http = {
    get: () =>
      Promise.resolve({ status: 200, body: '{"errorCode":"024"}', etag: null, lastModified: null }),
  };
  await assert.rejects(naverNews({ clientId: 'a', clientSecret: 'b' }).fetch(http, none));
});

// The store needs PostgreSQL: CI and a local test stack set TEST_DATABASE_URL. Each test makes a database of its own.
async function ownDatabase(t: TestContext) {
  const source = new URL(process.env.TEST_DATABASE_URL ?? '');
  const name = `economy_test_${process.pid}_${randomBytes(4).toString('hex')}`;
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
    '004_stories.sql',
    '011_summaries.sql',
    '021_summary_failures.sql',
    '028_summary_usage.sql',
    '032_summary_calls.sql',
    '014_story_state.sql',
    '017_feed_settings.sql',
    '019_held_securities.sql',
    '015_briefings.sql',
    '031_morning_briefs.sql',
  ]) {
    await pool.query(
      readFileSync(join(import.meta.dirname, '../../database/migrations', file), 'utf8'),
    );
  }
  await pool.query(
    "INSERT INTO sources (id, name) VALUES ('naver-news', 'Naver'), ('maeil-economy', 'Maeil'), ('yonhap-economy', 'Yonhap')",
  );
  return pool;
}

async function addStory(pool: Pool, n: number, source: string, hot: number) {
  const story = await pool.query<{ id: number }>(
    'INSERT INTO stories (title, url, hot_score) VALUES ($1, $2, $3) RETURNING id',
    [`Story ${n}`, `https://a.example/${n}`, hot],
  );
  await pool.query(
    'INSERT INTO articles (source_id, url, url_key, title, story_id) VALUES ($1, $2, $3, $4, $5)',
    [source, `https://a.example/${n}`, `a.example/${n}`, `Story ${n}`, story.rows[0].id],
  );
}

test('Naver stories show in the economy tab but never go to the summary job or the AI tools', async (t) => {
  if (!process.env.TEST_DATABASE_URL) return t.skip('TEST_DATABASE_URL is not set');
  const pool = await ownDatabase(t);
  await addStory(pool, 1, 'naver-news', 9);
  await addStory(pool, 2, 'maeil-economy', 8);
  const query = {
    topic: 'economy' as const,
    q: '',
    bookmarked: false,
    unread: false,
    limit: 10,
    offset: 0,
  };
  assert.deepEqual(
    (await listFeed(pool, query)).map((item) => item.title),
    ['Story 1', 'Story 2'],
  );
  assert.deepEqual(
    (await listFeed(pool, { ...query, forAi: true })).map((item) => item.title),
    ['Story 2'],
  );
  const sent: string[] = [];
  const result = await summarizeTop(
    pool,
    {
      summarize: (input) => {
        sent.push(input.title);
        return Promise.resolve({ summary: '요약', tags: [], model: 'm', tokens: 10 });
      },
    },
    { dailyTokens: 60000, log: quiet },
  );
  assert.deepEqual(sent, ['Story 2']);
  assert.equal(result.made, 1);
});

test('a Yonhap story goes into the stored briefing, and never to an AI', async (t) => {
  if (!process.env.TEST_DATABASE_URL) return t.skip('TEST_DATABASE_URL is not set');
  const pool = await ownDatabase(t);
  await addStory(pool, 1, 'yonhap-economy', 9);
  await addStory(pool, 2, 'maeil-economy', 8);
  const { topics } = await makeBriefing(pool);
  assert.deepEqual(
    topics.economy.map((story) => story.title),
    ['Story 1', 'Story 2'],
  );
  assert.deepEqual(
    (await pickStories(pool)).map(({ story }) => story.title),
    ['Story 2'],
  );
});

test('Naver articles older than the retention are deleted after a run, other sources keep theirs', async (t) => {
  if (!process.env.TEST_DATABASE_URL) return t.skip('TEST_DATABASE_URL is not set');
  const pool = await ownDatabase(t);
  await addStory(pool, 1, 'naver-news', 1);
  await addStory(pool, 2, 'naver-news', 1);
  await addStory(pool, 3, 'maeil-economy', 1);
  await pool.query(
    "UPDATE articles SET first_seen_at = now() - interval '15 days' WHERE url IN ('https://a.example/1', 'https://a.example/3')",
  );
  const http: Http = {
    get: () =>
      Promise.resolve({ status: 200, body: naverBody([]), etag: null, lastModified: null }),
  };
  const queue = collectQueue(pool, naverNews({ clientId: 'a', clientSecret: 'b' }), http, quiet);
  await queue.handler({}, job);
  const left = await pool.query<{ url: string }>('SELECT url FROM articles ORDER BY url');
  assert.deepEqual(
    left.rows.map((row) => row.url),
    ['https://a.example/2', 'https://a.example/3'],
  );
  // The story that lost its only article is removed by the regrouping that follows every run.
  const stories = await pool.query('SELECT id FROM stories');
  assert.equal(stories.rowCount, 2);
});

test('a link stored by Naver and then by Maeil shows both sources and outlives the Naver retention', async (t) => {
  if (!process.env.TEST_DATABASE_URL) return t.skip('TEST_DATABASE_URL is not set');
  const pool = await ownDatabase(t);
  const item = (title: string) => ({
    url: 'https://a.example/rate',
    title,
    author: null,
    publishedAt: new Date(),
    score: null,
    comments: null,
    tags: [],
  });
  await saveItems(pool, 'naver-news', [item('Base rate held (Naver copy)')]);
  await saveItems(pool, 'maeil-economy', [item('Base rate held')]);
  await refreshStories(pool);
  const query = {
    topic: 'economy' as const,
    q: '',
    bookmarked: false,
    unread: false,
    limit: 10,
    offset: 0,
  };
  const both = await listFeed(pool, query);
  assert.equal(both.length, 1);
  assert.deepEqual(both[0].sources, ['Maeil', 'Naver']);
  assert.equal(both[0].title, 'Base rate held');
  // Naver's terms: the story stays away from the AI tools while it has a Naver article.
  assert.deepEqual(await listFeed(pool, { ...query, forAi: true }), []);

  await pool.query("UPDATE articles SET first_seen_at = now() - interval '15 days'");
  const http: Http = {
    get: () =>
      Promise.resolve({ status: 200, body: naverBody([]), etag: null, lastModified: null }),
  };
  const queue = collectQueue(pool, naverNews({ clientId: 'a', clientSecret: 'b' }), http, quiet);
  await queue.handler({}, job);
  const left = await pool.query<{ source_id: string }>('SELECT source_id FROM articles');
  assert.deepEqual(left.rows, [{ source_id: 'maeil-economy' }]);
  const [story] = await listFeed(pool, { ...query, forAi: true });
  assert.equal(story.title, 'Base rate held');
  assert.equal(story.sources.length, 1);
});

test('a stored briefing never holds a Naver title or link, before or after the retention', async (t) => {
  if (!process.env.TEST_DATABASE_URL) return t.skip('TEST_DATABASE_URL is not set');
  const pool = await ownDatabase(t);
  const item = (url: string, title: string, score: number) => ({
    url,
    title,
    author: null,
    publishedAt: new Date(),
    score,
    comments: null,
    tags: [],
  });
  await saveItems(pool, 'naver-news', [
    item('https://n.news.naver.com/only', 'Only Naver has this one', 100),
    item('https://a.example/rate', 'Base rate held (Naver copy)', 90),
  ]);
  await saveItems(pool, 'maeil-economy', [
    item('https://a.example/rate', 'Base rate held', 1),
    item('https://a.example/won', 'Won gains against the dollar', 1),
  ]);
  await refreshStories(pool);
  const { day, topics } = await makeBriefing(pool);
  assert.deepEqual(
    topics.economy.map((story) => story.title),
    ['Base rate held', 'Won gains against the dollar'],
  );

  await pool.query("UPDATE articles SET first_seen_at = now() - interval '15 days'");
  await pool.query('UPDATE briefings SET day = day - 15 WHERE day = $1', [day]);
  const http: Http = {
    get: () =>
      Promise.resolve({ status: 200, body: naverBody([]), etag: null, lastModified: null }),
  };
  await collectQueue(pool, naverNews({ clientId: 'a', clientSecret: 'b' }), http, quiet).handler(
    {},
    job,
  );
  const stored = await pool.query<{ topics: string }>(
    'SELECT topics::text AS topics FROM briefings',
  );
  assert.equal(stored.rowCount, 1);
  assert.doesNotMatch(stored.rows[0].topics, /Only Naver|Naver copy|naver\.com/);
  // The page still has the past day.
  assert.equal((await readBriefing(pool, null))?.topics.economy.length, 2);
});
