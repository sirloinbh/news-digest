import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';

import { Pool } from 'pg';

import { createHttp } from '../src/collect/http.js';
import { collectQueue } from '../src/collect/queue.js';
import { parseFeed } from '../src/collect/rss.js';
import { cisaKev } from '../src/collect/sources/cisa-kev.js';
import { hackerNews } from '../src/collect/sources/hacker-news.js';
import { kakaoTech } from '../src/collect/sources/kakao-tech.js';
import { saveItems } from '../src/collect/store.js';
import { refreshStories } from '../src/collect/stories.js';
import type { Http, HttpResponse, Item } from '../src/collect/types.js';
import { cleanUrl, urlKey } from '../src/collect/url.js';
import { HttpError } from '../src/standard/http.js';
import { NonRetryable, wrapHandler } from '../src/standard/jobs.js';

// Source adapters and the article store (#3). Every feed and API answer here is a made-up fixture: CI makes no network calls.

const ok = (body: unknown, extra: Partial<HttpResponse> = {}): HttpResponse => ({
  status: 200,
  body: typeof body === 'string' ? body : JSON.stringify(body),
  etag: null,
  lastModified: null,
  ...extra,
});
const fakeHttp = (routes: Record<string, HttpResponse | Error>): Http => ({
  get: (url) => {
    const answer = routes[url];
    if (!answer) return Promise.reject(new Error(`unexpected request ${url}`));
    return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
  },
});
const item = (url: string, title = 'A title'): Item => ({
  url,
  title,
  author: null,
  publishedAt: null,
  score: null,
  comments: null,
  tags: [],
});
const none = { etag: null, lastModified: null };
const job = { id: '1', queue: 'q', attempt: 1, requestId: null };

test('cleanUrl drops the fragment and tracking parameters and refuses other schemes', () => {
  assert.equal(
    cleanUrl('https://Example.com/a?utm_source=x&b=2&a=1#top'),
    'https://example.com/a?a=1&b=2',
  );
  assert.equal(cleanUrl('javascript:alert(1)'), null);
  assert.equal(cleanUrl('not a url'), null);
});

test('urlKey is the same for http, https, www, a trailing slash and tracking links', () => {
  const key = urlKey('https://example.com/post');
  assert.equal(key, 'example.com/post');
  assert.equal(urlKey('http://www.example.com/post/?utm_campaign=a#x'), key);
  assert.notEqual(urlKey('https://example.com/post?id=2'), key);
});

const RSS = `<?xml version="1.0"?>
<rss version="2.0" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:content="http://purl.org/rss/1.0/modules/content/">
  <channel>
    <title>Blog</title>
    <item>
      <title><![CDATA[Hello <b>world</b>]]></title>
      <link>https://blog.example.com/hello?utm_source=rss</link>
      <dc:creator>Kim</dc:creator>
      <pubDate>Wed, 02 Dec 2026 09:00:00 GMT</pubDate>
      <category>Backend</category>
      <category>Node</category>
      <content:encoded><![CDATA[<p>The full body that must never be stored</p>]]></content:encoded>
    </item>
    <item><title>No link</title></item>
    <item><title>Bad scheme</title><link>javascript:alert(1)</link></item>
  </channel>
</rss>`;

test('parseFeed reads RSS items, skips unusable ones and keeps no body', () => {
  const items = parseFeed(RSS, ['blog']);
  assert.equal(items.length, 1);
  assert.equal(items[0].title, 'Hello world');
  assert.equal(items[0].url, 'https://blog.example.com/hello');
  assert.equal(items[0].author, 'Kim');
  assert.deepEqual(items[0].tags, ['blog', 'backend', 'node']);
  assert.equal(items[0].publishedAt?.toISOString(), '2026-12-02T09:00:00.000Z');
  assert.equal(JSON.stringify(items).includes('full body'), false);
});

const ATOM = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Atom</title>
  <entry>
    <title type="html">An entry</title>
    <link rel="self" href="https://example.com/feed/1"/>
    <link rel="alternate" href="https://example.com/entries/1"/>
    <author><name>Lee</name></author>
    <updated>2026-12-01T00:00:00Z</updated>
    <content type="html">Body that is not kept</content>
  </entry>
</feed>`;

test('parseFeed reads Atom entries with the alternate link and the author name', () => {
  const [entry] = parseFeed(ATOM);
  assert.equal(entry.url, 'https://example.com/entries/1');
  assert.equal(entry.title, 'An entry');
  assert.equal(entry.author, 'Lee');
  assert.equal(entry.publishedAt?.toISOString(), '2026-12-01T00:00:00.000Z');
});

test('parseFeed refuses text that is not a feed', () => {
  assert.throws(() => parseFeed('<html><body>Not a feed</body></html>'), /Not an RSS or Atom feed/);
});

test('the Hacker News adapter reads top stories and links text posts to their discussion', async () => {
  const base = 'https://hacker-news.firebaseio.com/v0';
  const http = fakeHttp({
    [`${base}/topstories.json`]: ok([1, 2, 3, 4]),
    [`${base}/item/1.json`]: ok({
      id: 1,
      type: 'story',
      title: 'Linked',
      url: 'https://a.example/x',
      by: 'pg',
      time: 1764662400,
      score: 120,
      descendants: 45,
    }),
    [`${base}/item/2.json`]: ok({ id: 2, type: 'story', title: 'Ask HN: something' }),
    [`${base}/item/3.json`]: ok({ id: 3, type: 'job', title: 'Not a story' }),
    [`${base}/item/4.json`]: ok({ id: 4, type: 'story', title: 'Gone', dead: true }),
  });
  const result = await hackerNews.fetch(http, none);
  assert.equal(result.notModified, false);
  if (result.notModified) return;
  assert.deepEqual(
    result.items.map((i) => i.url),
    ['https://a.example/x', 'https://news.ycombinator.com/item?id=2'],
  );
  assert.equal(result.items[0].score, 120);
  assert.equal(result.items[0].comments, 45);
  assert.equal(result.items[0].publishedAt?.toISOString(), '2025-12-02T08:00:00.000Z');
});

test('the CISA KEV adapter keeps the newest entries and links to the NVD page', async () => {
  const url = 'https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json';
  const http = fakeHttp({
    [url]: ok(
      {
        vulnerabilities: [
          { cveID: 'CVE-2026-0001', vulnerabilityName: 'Old bug', dateAdded: '2026-01-02' },
          { cveID: 'CVE-2026-0002', vulnerabilityName: 'New bug', dateAdded: '2026-11-30' },
        ],
      },
      { etag: '"v1"' },
    ),
  });
  const result = await cisaKev.fetch(http, none);
  assert.equal(result.notModified, false);
  if (result.notModified) return;
  assert.equal(result.etag, '"v1"');
  assert.equal(result.items[0].title, 'CVE-2026-0002: New bug');
  assert.equal(result.items[0].url, 'https://nvd.nist.gov/vuln/detail/CVE-2026-0002');
  assert.deepEqual(result.items[0].tags, ['security', 'kev']);
});

test('an adapter reports a 304 as not modified', async () => {
  const http = fakeHttp({ 'https://tech.kakao.com/feed/': ok('', { status: 304 }) });
  assert.deepEqual(await kakaoTech.fetch(http, { etag: '"a"', lastModified: null }), {
    notModified: true,
  });
});

test('the real http client sends the stored ETag and treats 304 as an empty answer', async () => {
  let seen: Headers | undefined;
  const http = createHttp((async (_url: string, init?: RequestInit) => {
    seen = new Headers(init?.headers);
    return new Response(null, { status: 304 });
  }) as typeof fetch);
  const response = await http.get('https://example.com/feed', {
    etag: '"abc"',
    lastModified: 'Wed, 02 Dec 2026 09:00:00 GMT',
  });
  assert.equal(response.status, 304);
  assert.equal(seen?.get('if-none-match'), '"abc"');
  assert.equal(seen?.get('if-modified-since'), 'Wed, 02 Dec 2026 09:00:00 GMT');
  assert.match(seen?.get('user-agent') ?? '', /^news-digest\//);
});

test('the real http client throws an HttpError for other non-2xx answers', async () => {
  const http = createHttp((async () => new Response('no', { status: 503 })) as typeof fetch);
  await assert.rejects(
    http.get('https://example.com/feed'),
    (error) => error instanceof HttpError && error.status === 503,
  );
});

test('the real http client refuses a body over the limit, declared or streamed', async () => {
  const declared = createHttp(
    (async () =>
      new Response('x', { status: 200, headers: { 'content-length': '100' } })) as typeof fetch,
    10,
  );
  await assert.rejects(declared.get('https://example.com/feed'), /more than 10 bytes/);

  let pulled = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      pulled++;
      if (pulled > 1000) controller.close();
      else controller.enqueue(new TextEncoder().encode('0123456789'));
    },
  });
  const chunked = createHttp(
    (async () => new Response(stream, { status: 200 })) as typeof fetch,
    25,
  );
  await assert.rejects(chunked.get('https://example.com/feed'), /more than 25 bytes/);
  assert.ok(pulled < 10, `read ${pulled} chunks of an endless body`);

  const fits = createHttp(
    (async () => new Response('한글 ok', { status: 200 })) as typeof fetch,
    20,
  );
  assert.equal((await fits.get('https://example.com/feed')).body, '한글 ok');
});

// A recording stand-in for the database, to test the job without PostgreSQL.
function recordingDb() {
  const queries: string[] = [];
  return {
    queries,
    db: {
      query: (text: string) => {
        queries.push(text.trim().split(/\s+/).slice(0, 3).join(' '));
        return Promise.resolve({ rows: [] });
      },
    },
  };
}
const quiet = () => undefined;

test('a 4xx from a source ends its job at once, and the failure is recorded on the source', async () => {
  const { db, queries } = recordingDb();
  const http = fakeHttp({ 'https://tech.kakao.com/feed/': new HttpError(404, 'gone') });
  const queue = collectQueue(db as never, kakaoTech, http, quiet);
  await assert.rejects(queue.handler({}, job), NonRetryable);
  assert.ok(queries.some((q) => q.startsWith('INSERT INTO sources')));
});

test('a 5xx or a 429 stays retryable', async () => {
  for (const status of [500, 429]) {
    const { db } = recordingDb();
    const http = fakeHttp({ 'https://tech.kakao.com/feed/': new HttpError(status, 'busy') });
    const queue = collectQueue(db as never, kakaoTech, http, quiet);
    await assert.rejects(
      queue.handler({}, job),
      (error) => error instanceof HttpError && !(error instanceof NonRetryable),
    );
  }
});

test('a fetch that works on the retry writes no error line; one that never works writes one', async () => {
  const lines: Record<string, unknown>[] = [];
  const log = (line: Record<string, unknown>) => void lines.push(line);
  let calls = 0;
  const flaky: Http = {
    get: () =>
      ++calls === 1 ? Promise.reject(new HttpError(503, 'busy')) : Promise.resolve(ok(RSS)),
  };
  const { db } = recordingDb();
  const noStories = { ...db, connect: () => Promise.resolve({ ...db, release: () => undefined }) };
  const run = wrapHandler(collectQueue(noStories as never, kakaoTech, flaky, log), log);
  const attempt = (retryCount: number) => ({ id: '1', name: 'q', data: {}, retryCount });
  assert.equal((await run([attempt(0)]))[0].status, 'failed');
  assert.equal((await run([attempt(1)]))[0].status, 'completed');
  assert.deepEqual(
    lines.filter((line) => line.level === 'error'),
    [],
  );
  assert.ok(lines.some((line) => line.event === 'collect_failed' && line.level === 'warn'));

  lines.length = 0;
  const down = fakeHttp({ 'https://tech.kakao.com/feed/': new HttpError(503, 'busy') });
  await wrapHandler(collectQueue(noStories as never, kakaoTech, down, log), log)([attempt(3)]);
  assert.equal(lines.filter((line) => line.level === 'error').length, 1);
});

test('each source has its own queue name and cron', () => {
  const queues = [hackerNews, cisaKev, kakaoTech].map((a) =>
    collectQueue({} as never, a, fakeHttp({}), quiet),
  );
  assert.deepEqual(
    queues.map((q) => q.name),
    ['collect-hacker-news', 'collect-cisa-kev', 'collect-kakao-tech'],
  );
  assert.ok(queues.every((q) => typeof q.schedule === 'string'));
});

// The store needs PostgreSQL: CI and a local test stack set TEST_DATABASE_URL. Each test makes a database of its own.
async function ownDatabase(t: TestContext) {
  const source = new URL(process.env.TEST_DATABASE_URL ?? '');
  const name = `collect_test_${process.pid}_${randomBytes(4).toString('hex')}`;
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
  for (const file of ['003_articles.sql', '004_stories.sql', '027_articles_per_source.sql']) {
    await pool.query(
      readFileSync(join(import.meta.dirname, '../../database/migrations', file), 'utf8'),
    );
  }
  return pool;
}

test('an item of a recurring source is ranked again after a month; other sources keep their first time', async (t) => {
  if (!process.env.TEST_DATABASE_URL) return t.skip('TEST_DATABASE_URL is not set');
  const pool = await ownDatabase(t);
  await pool.query("INSERT INTO sources (id, name) VALUES ('github-rising', 'R'), ('s', 'S')");
  const repo = (title: string) => ({
    ...item('https://github.com/a/b', title),
    publishedAt: new Date(),
    score: 50,
  });
  // A headline of its own, or the two would be one story.
  const post = (title: string) => ({
    ...item('https://a.example/post', title),
    publishedAt: new Date(),
  });
  const save = async (title: string) => {
    await saveItems(pool, 'github-rising', [repo(title)], { recurring: true });
    await saveItems(pool, 's', [post(`${title.split(' ')[0]} post about gardening`)]);
  };
  const read = async () => {
    const rows = await pool.query<{ source_id: string; title: string; days: number }>(
      `SELECT source_id, title, EXTRACT(day FROM now() - published_at)::int AS days
         FROM articles ORDER BY source_id`,
    );
    return rows.rows.map((row) => [row.source_id, row.title, row.days]);
  };
  await save('First words here');
  await refreshStories(pool);
  const first = await pool.query('SELECT id FROM stories WHERE url LIKE $1', ['%github%']);

  // Three days later it is still in the window: nothing is renewed, so the story goes on ageing.
  await pool.query("UPDATE articles SET published_at = now() - interval '3 days'");
  await save('Second words here');
  assert.deepEqual(await read(), [
    ['github-rising', 'First words here', 3],
    ['s', 'First post about gardening', 3],
  ]);

  // A month later its story has long lost its score. Rising again brings the same story back.
  await pool.query("UPDATE articles SET published_at = now() - interval '30 days'");
  await pool.query('UPDATE stories SET hot_score = 0');
  await save('Third words here');
  assert.deepEqual(await read(), [
    ['github-rising', 'Third words here', 0],
    ['s', 'First post about gardening', 30],
  ]);
  await refreshStories(pool);
  const hot = await pool.query('SELECT id, title FROM stories ORDER BY hot_score DESC LIMIT 1');
  assert.deepEqual(hot.rows, [{ id: first.rows[0].id, title: 'Third words here' }]);
});

test('saving the same items again adds nothing, and a duplicate link inside one batch is stored once', async (t) => {
  if (!process.env.TEST_DATABASE_URL) return t.skip('TEST_DATABASE_URL is not set');
  const pool = await ownDatabase(t);
  await pool.query("INSERT INTO sources (id, name) VALUES ('s', 'S')");
  const first = [
    { ...item('https://a.example/post?utm_source=x', 'One'), score: 5 },
    item('http://www.a.example/post/', 'One again'),
    item('https://b.example/two', 'Two'),
  ];
  assert.equal(await saveItems(pool, 's', first), 2);
  assert.equal(await saveItems(pool, 's', first), 0);
  const refreshed = [{ ...item('https://a.example/post', 'One'), score: 9, comments: 3 }];
  assert.equal(await saveItems(pool, 's', refreshed), 0);
  const rows = await pool.query('SELECT title, score, comments FROM articles ORDER BY title');
  assert.deepEqual(rows.rows, [
    { title: 'One', score: 9, comments: 3 },
    { title: 'Two', score: null, comments: null },
  ]);
});

test('a run whose title has an emoji on the cut boundary is stored', async (t) => {
  if (!process.env.TEST_DATABASE_URL) return t.skip('TEST_DATABASE_URL is not set');
  const pool = await ownDatabase(t);
  await pool.query("INSERT INTO sources (id, name) VALUES ('s', 'S')");
  const title = `${'a'.repeat(299)}😀 and more`;
  const items = parseFeed(
    `<rss><channel><item><title>${title}</title><link>https://a.example/x</link></item>
      <item><title>Next</title><link>https://a.example/y</link></item></channel></rss>`,
  );
  assert.equal(await saveItems(pool, 's', items), 2);
  const rows = await pool.query('SELECT title FROM articles ORDER BY url');
  assert.deepEqual(rows.rows, [{ title: 'a'.repeat(299) }, { title: 'Next' }]);
});

test('the first run of a source on an empty database stores its items without an error', async (t) => {
  if (!process.env.TEST_DATABASE_URL) return t.skip('TEST_DATABASE_URL is not set');
  const pool = await ownDatabase(t);
  const http = fakeHttp({ 'https://tech.kakao.com/feed/': ok(RSS) });
  const lines: Record<string, unknown>[] = [];
  const queue = collectQueue(pool, kakaoTech, http, (line) => lines.push(line));
  assert.deepEqual(await queue.handler({}, job), { fetched: 1, added: 1 });
  assert.deepEqual(
    lines.filter((line) => line.level === 'error'),
    [],
  );
  const stored = await pool.query(
    'SELECT s.id, s.last_error, a.title FROM sources s JOIN articles a ON a.source_id = s.id',
  );
  assert.deepEqual(stored.rows, [{ id: 'kakao-tech', last_error: null, title: 'Hello world' }]);
});
