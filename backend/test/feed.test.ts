import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';

import { Pool } from 'pg';

import { createApp } from '../src/app.js';
import { feedQuery, stateBody } from '../src/feed/routes.js';
import { keywordPattern, settingsSchema } from '../src/feed/settings.js';
import { operations } from '../src/openapi.js';
import { listen } from './listen.js';
import { expectResponse } from './standard/response.js';

// The feed query and its read and bookmark state (#6). Made-up stories only.

test('the feed query has defaults and bounds', () => {
  assert.deepEqual(feedQuery.parse({}), {
    topic: 'dev',
    q: '',
    bookmarked: false,
    unread: false,
    limit: 30,
    offset: 0,
  });
  assert.equal(feedQuery.safeParse({ topic: 'jobs' }).success, false);
  assert.equal(feedQuery.safeParse({ limit: '101' }).success, false);
  assert.equal(feedQuery.parse({ bookmarked: 'true', q: '  rust ' }).q, 'rust');
  assert.equal(stateBody.safeParse({}).success, false);
  assert.equal(stateBody.safeParse({ read: true }).success, true);
});

async function ownDatabase(t: TestContext) {
  const source = new URL(process.env.TEST_DATABASE_URL ?? '');
  const name = `feed_test_${process.pid}_${randomBytes(4).toString('hex')}`;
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
  await pool.query(
    "INSERT INTO sources (id, name) VALUES ('hacker-news', 'Hacker News'), ('cisa-kev', 'CISA KEV')",
  );
  // Story 1 and 2 are developer stories, 3 is a security story. Hotness orders them 1, 2, 3.
  const stories: [string, string, number][] = [
    ['Rust 2.0 released', 'hacker-news', 9],
    ['100% fast_build tips', 'hacker-news', 8],
    ['Exploited flaw in a router', 'cisa-kev', 7],
  ];
  for (const [i, [title, source, hot]] of stories.entries()) {
    const story = await pool.query<{ id: number }>(
      'INSERT INTO stories (title, url, hot_score) VALUES ($1, $2, $3) RETURNING id',
      [title, `https://a.example/${i + 1}`, hot],
    );
    await pool.query(
      'INSERT INTO articles (source_id, url, url_key, title, story_id) VALUES ($1, $2, $3, $4, $5)',
      [source, `https://a.example/${i + 1}`, `a.example/${i + 1}`, title, story.rows[0].id],
    );
  }
  await pool.query(
    `INSERT INTO story_summaries (story_id, url_key, summary_ko, tags, model, tokens)
     VALUES (1, 'a.example/1', '러스트 새 버전이 나왔습니다', '["rust"]', 'shared-ai', 10)`,
  );
  return pool;
}

type Item = {
  id: number;
  title: string;
  summary: string | null;
  tags: string[];
  sources: string[];
  read: boolean;
  bookmarked: boolean;
  stack: boolean;
};

test('tabs, search, read and bookmark state work over the API', async (t) => {
  if (!process.env.TEST_DATABASE_URL) return t.skip('TEST_DATABASE_URL is not set');
  const pool = await ownDatabase(t);
  const server = await listen(createApp(pool));
  t.after(() => void server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const send = async (path: string, init?: RequestInit) => {
    const res = await fetch(base + path, {
      headers: { 'content-type': 'application/json' },
      ...init,
    });
    return { status: res.status, body: (await res.json()) as { items?: Item[] } };
  };
  const feed = async (query = '') => (await send(`/api/feed${query}`)).body.items!;

  const dev = await feed();
  assert.deepEqual(
    dev.map((item) => item.title),
    ['Rust 2.0 released', '100% fast_build tips'],
  );
  assert.equal(dev[0].summary, '러스트 새 버전이 나왔습니다');
  assert.deepEqual(dev[0].tags, ['rust']);
  assert.deepEqual(dev[0].sources, ['Hacker News']);
  assert.equal(dev[1].summary, null);
  assert.deepEqual(
    (await feed('?topic=security')).map((item) => item.title),
    ['Exploited flaw in a router'],
  );
  assert.deepEqual(await feed('?topic=economy'), []);

  // The search matches titles and summaries, and `%` and `_` are literal.
  assert.deepEqual(
    (await feed('?q=%EB%9F%AC%EC%8A%A4%ED%8A%B8')).map((item) => item.id),
    [1],
  );
  assert.deepEqual(
    (await feed('?q=100%25')).map((item) => item.id),
    [2],
  );
  assert.deepEqual(await feed('?q=%25'), [dev[1]]);
  assert.equal((await feed('?q=fast_b')).length, 1);
  assert.deepEqual(await feed('?q=fastXbuild'), []);

  // Read and bookmark state.
  const put = (id: number, body: unknown) =>
    send(`/api/feed/${id}/state`, { method: 'PUT', body: JSON.stringify(body) });
  assert.equal((await put(1, { read: true })).status, 200);
  assert.equal((await put(2, { bookmarked: true })).status, 200);
  const after = await feed();
  assert.deepEqual(
    after.map((item) => [item.read, item.bookmarked]),
    [
      [true, false],
      [false, true],
    ],
  );
  assert.deepEqual(
    (await feed('?unread=true')).map((item) => item.id),
    [2],
  );
  assert.deepEqual(
    (await feed('?bookmarked=true')).map((item) => item.id),
    [2],
  );
  // Setting one flag keeps the other, and a flag can be cleared.
  await put(1, { bookmarked: true });
  await put(1, { read: false });
  const first = (await feed())[0];
  assert.deepEqual([first.read, first.bookmarked], [false, true]);
  assert.equal((await put(999, { read: true })).status, 404);
  assert.equal((await put(1, {})).status, 400);
});

test('keyword patterns match whole ASCII words and Korean text anywhere', () => {
  assert.equal(keywordPattern([]), null);
  assert.equal(keywordPattern(['react']), '(^|[^[:alnum:]])(react)([^[:alnum:]]|$)');
  assert.equal(
    keywordPattern(['node.js', '리액트']),
    String.raw`(^|[^[:alnum:]])(node\.js)([^[:alnum:]]|$)|리액트`,
  );
  assert.equal(settingsSchema.safeParse({ stack: ['bad;word'], muted: [] }).success, false);
  assert.equal(
    settingsSchema.safeParse({ stack: ['c++', 'C#', '리액트 네이티브'], muted: [] }).success,
    true,
  );
  assert.deepEqual(settingsSchema.parse({ stack: ['React', 'react', ' Vite '], muted: [] }).stack, [
    'react',
    'Vite',
  ]);
});

test('stories about my stack get the badge and rank higher, and muted words hide a story', async (t) => {
  if (!process.env.TEST_DATABASE_URL) return t.skip('TEST_DATABASE_URL is not set');
  const pool = await ownDatabase(t);
  const extra: [string, number][] = [
    ['React 20 is out', 7],
    ['Crypto token pumps', 7.5],
    ['Reactor design notes', 6.9],
  ];
  for (const [i, [title, hot]] of extra.entries()) {
    const story = await pool.query<{ id: number }>(
      'INSERT INTO stories (title, url, hot_score) VALUES ($1, $2, $3) RETURNING id',
      [title, `https://b.example/${i}`, hot],
    );
    await pool.query(
      "INSERT INTO articles (source_id, url, url_key, title, story_id) VALUES ('hacker-news', $1, $2, $3, $4)",
      [`https://b.example/${i}`, `b.example/${i}`, title, story.rows[0].id],
    );
  }
  const server = await listen(createApp(pool));
  t.after(() => void server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = async (path: string, init?: RequestInit) => {
    const res = await fetch(base + path, {
      headers: { 'content-type': 'application/json' },
      ...init,
    });
    return { status: res.status, body: (await res.json()) as { items?: Item[]; stack?: string[] } };
  };
  const titles = async (query = '') =>
    (await call(`/api/feed${query}`)).body.items!.map((i) => i.title);

  // The default stack has "react": 7 x 1.5 outranks 9, and "Reactor" is not the word react.
  assert.equal((await call('/api/feed-settings')).body.stack?.includes('typescript'), true);
  const dev = (await call('/api/feed')).body.items!;
  assert.deepEqual(
    dev.map((i) => [i.title, i.stack]),
    [
      ['React 20 is out', true],
      ['Rust 2.0 released', false],
      ['100% fast_build tips', false],
      ['Crypto token pumps', false],
      ['Reactor design notes', false],
    ],
  );

  // Mute: hidden in the feed, still there when bookmarked; the stack list can be emptied.
  const saved = await call('/api/feed-settings', {
    method: 'PUT',
    body: JSON.stringify({ stack: [], muted: ['crypto'] }),
  });
  assert.equal(saved.status, 200);
  assert.deepEqual(await titles(), [
    'Rust 2.0 released',
    '100% fast_build tips',
    'React 20 is out',
    'Reactor design notes',
  ]);
  const crypto = dev.find((i) => i.title === 'Crypto token pumps')!;
  await call(`/api/feed/${crypto.id}/state`, {
    method: 'PUT',
    body: JSON.stringify({ bookmarked: true }),
  });
  assert.deepEqual(await titles('?bookmarked=true'), ['Crypto token pumps']);
  assert.equal(
    (
      await call('/api/feed-settings', {
        method: 'PUT',
        body: JSON.stringify({ stack: ['x;y'], muted: [] }),
      })
    ).status,
    400,
  );
});

test('mark all as read covers the list of one topic up to its load, and can be undone', async (t) => {
  if (!process.env.TEST_DATABASE_URL) return t.skip('TEST_DATABASE_URL is not set');
  const pool = await ownDatabase(t);
  const add = async (title: string, seen = 'now()', published = 'now()') => {
    const story = await pool.query<{ id: string }>(
      `INSERT INTO stories (title, url, hot_score, first_seen_at, published_at)
       VALUES ($1, 'https://c.example', 5, ${seen}, ${published}) RETURNING id`,
      [title],
    );
    const id = Number(story.rows[0].id);
    await pool.query(
      "INSERT INTO articles (source_id, url, url_key, title, story_id) VALUES ('hacker-news', $1, $2, $3, $4)",
      [`https://c.example/${id}`, `c.example/${id}`, title, id],
    );
    return id;
  };
  const muted = await add('Crypto token pumps');
  const old = await add('Old news', "now() - interval '90 days'", "now() - interval '90 days'");
  const server = await listen(createApp(pool));
  t.after(() => void server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const send = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(base + path, {
      method,
      headers: { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, data: (await res.json()) as Record<string, unknown> };
  };
  const readIds = async () =>
    (
      await pool.query<{ id: number }>(
        'SELECT story_id::int AS id FROM story_state WHERE read_at IS NOT NULL ORDER BY story_id',
      )
    ).rows.map((row) => row.id);
  await send('PUT', '/api/feed-settings', { stack: [], muted: ['crypto'] });
  // Story 1 is read already and story 2 is bookmarked: the undo must keep both.
  await send('PUT', '/api/feed/1/state', { read: true });
  await send('PUT', '/api/feed/2/state', { bookmarked: true });
  const third = await add('Third developer story', "now() - interval '1 minute'");
  const { loadedAt } = (await send('GET', '/api/feed?limit=1')).data;
  const late = await add('Arrived later', "now() + interval '1 second'");

  const marked = await send('POST', '/api/feed/read-all', { topic: 'dev', loadedAt });
  expectResponse(operations, 'POST /api/feed/read-all', marked);
  assert.equal(marked.data.count, 2);
  // Not the security story (3), the muted one, the one outside the time window or the late one.
  const ids = await readIds();
  assert.deepEqual(ids, [1, 2, third]);
  for (const id of [3, muted, old, late]) assert.ok(!ids.includes(id));
  const again = await send('POST', '/api/feed/read-all', { topic: 'dev', loadedAt });
  assert.deepEqual(again.data, { count: 0, readAt: null });

  const undone = await send('POST', '/api/feed/read-all/undo', { readAt: marked.data.readAt });
  expectResponse(operations, 'POST /api/feed/read-all/undo', undone);
  assert.equal(undone.data.count, 2);
  assert.deepEqual(await readIds(), [1]);
  const kept = await pool.query(
    'SELECT 1 FROM story_state WHERE story_id = 2 AND bookmarked_at IS NOT NULL',
  );
  assert.equal(kept.rowCount, 1);

  for (const body of [{ topic: 'jobs', loadedAt }, { topic: 'dev' }]) {
    const refused = await send('POST', '/api/feed/read-all', body);
    assert.equal(refused.status, 400);
    expectResponse(operations, 'POST /api/feed/read-all', refused);
  }
});
