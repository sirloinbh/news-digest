import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';

import { Pool } from 'pg';

import { buildStories, hotScore, type Ranked, titleSimilarity } from '../src/collect/rank.js';
import { saveItems } from '../src/collect/store.js';
import { refreshStories, topStories } from '../src/collect/stories.js';

// Ranking and story grouping (#4). The day below is made up: fixed articles, fixed clock.

const NOW = new Date('2026-12-03T12:00:00Z');
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000);
let nextId = 1;
const article = (over: Partial<Ranked> & Pick<Ranked, 'sourceId' | 'title' | 'url'>): Ranked => ({
  id: nextId++,
  score: null,
  comments: null,
  publishedAt: hoursAgo(1),
  firstSeenAt: hoursAgo(1),
  ...over,
});

test('points from different sources are normalized, so 300 on Hacker News equals 100 elsewhere', () => {
  const hn = article({
    sourceId: 'hacker-news',
    title: 'a',
    url: 'https://a.example/1',
    score: 300,
  });
  const other = article({
    sourceId: 'other-source',
    title: 'a',
    url: 'https://a.example/2',
    score: 100,
  });
  assert.equal(hotScore(hn, NOW).toFixed(4), hotScore(other, NOW).toFixed(4));
  const small = article({
    sourceId: 'hacker-news',
    title: 'a',
    url: 'https://a.example/3',
    score: 30,
  });
  assert.ok(hotScore(small, NOW) < hotScore(hn, NOW));
});

test('the score halves every 12 hours, and an unscored item still gets a base score', () => {
  const fresh = article({
    sourceId: 'x',
    title: 'a',
    url: 'https://a.example/1',
    score: 50,
    publishedAt: NOW,
  });
  const old = { ...fresh, publishedAt: hoursAgo(12) };
  assert.ok(Math.abs(hotScore(old, NOW) - hotScore(fresh, NOW) / 2) < 1e-9);
  const feed = article({
    sourceId: 'kakao-tech',
    title: 'a',
    url: 'https://a.example/2',
    publishedAt: NOW,
  });
  assert.equal(hotScore(feed, NOW), 0.3);
});

test('title similarity ignores case and punctuation and needs at least three words', () => {
  assert.equal(
    titleSimilarity('Rust 2.0 released: what changed?', 'rust 2.0 Released - What Changed'),
    1,
  );
  assert.ok(titleSimilarity('Rust 2.0 released', 'Python 4 released') < 0.75);
  assert.equal(titleSimilarity('Hello world', 'Hello world'), 0);
});

test('the same link or the same headline from two sources becomes one story with a source bonus', () => {
  const a = article({
    sourceId: 'hacker-news',
    title: 'Postgres 19 is out with faster vacuum',
    url: 'https://pg.example/19?utm_source=hn',
    score: 100,
  });
  const b = article({
    sourceId: 'lobsters',
    title: 'Something else entirely about vacuum',
    url: 'http://www.pg.example/19/',
    score: 20,
  });
  const c = article({
    sourceId: 'dev-to',
    title: 'Postgres 19 is out with faster vacuum!',
    url: 'https://dev.example/pg19',
    score: 10,
  });
  const lone = article({
    sourceId: 'dev-to',
    title: 'Unrelated post about tea',
    url: 'https://tea.example/1',
    score: 100,
  });
  const stories = buildStories([a, b, c, lone], NOW);
  assert.equal(stories.length, 2);
  assert.equal(stories[0].articles.length, 3);
  assert.equal(stories[0].lead.id, a.id);
  assert.equal(stories[0].sourceCount, 3);
  assert.ok(stories[0].hotScore > hotScore(a, NOW));
  assert.equal(stories[1].articles.length, 1);
});

test('a repeated headline weeks apart stays two stories', () => {
  const a = article({
    sourceId: 'x',
    title: 'Weekly roundup of the best links',
    url: 'https://r.example/1',
    publishedAt: hoursAgo(1),
  });
  const b = article({
    sourceId: 'x',
    title: 'Weekly roundup of the best links',
    url: 'https://r.example/2',
    publishedAt: hoursAgo(24 * 14),
  });
  assert.equal(buildStories([a, b], NOW).length, 2);
});

test('the top of a fixture day comes out in the expected order', () => {
  const day = [
    article({
      sourceId: 'hacker-news',
      title: 'Old but huge thread about compilers',
      url: 'https://e.example/old',
      score: 600,
      comments: 300,
      publishedAt: hoursAgo(40),
    }),
    article({
      sourceId: 'hacker-news',
      title: 'Fresh launch of a new database engine',
      url: 'https://e.example/db',
      score: 250,
      comments: 90,
      publishedAt: hoursAgo(2),
    }),
    article({
      sourceId: 'dev-to',
      title: 'Fresh launch of a new database engine',
      url: 'https://d.example/db',
      score: 40,
      comments: 5,
      publishedAt: hoursAgo(3),
    }),
    article({
      sourceId: 'hacker-news',
      title: 'Small question about shell quoting',
      url: 'https://e.example/q',
      score: 12,
      comments: 4,
      publishedAt: hoursAgo(1),
    }),
    article({
      sourceId: 'kakao-tech',
      title: 'Notes from our platform team',
      url: 'https://tech.example/n',
      publishedAt: hoursAgo(1),
    }),
    article({
      sourceId: 'dev-to',
      title: 'Medium trending post on testing habits',
      url: 'https://d.example/t',
      score: 80,
      comments: 20,
      publishedAt: hoursAgo(6),
    }),
  ];
  const top = buildStories(day, NOW).map((s) => s.lead.title);
  assert.deepEqual(top, [
    'Fresh launch of a new database engine',
    'Medium trending post on testing habits',
    'Small question about shell quoting',
    'Notes from our platform team',
    'Old but huge thread about compilers',
  ]);
});

async function ownDatabase(t: TestContext) {
  const source = new URL(process.env.TEST_DATABASE_URL ?? '');
  const name = `rank_test_${process.pid}_${randomBytes(4).toString('hex')}`;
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
  for (const file of ['003_articles.sql', '004_stories.sql']) {
    await pool.query(
      readFileSync(join(import.meta.dirname, '../../database/migrations', file), 'utf8'),
    );
  }
  return pool;
}

test('refreshing stories groups stored articles, keeps story ids stable and is safe to repeat', async (t) => {
  if (!process.env.TEST_DATABASE_URL) return t.skip('TEST_DATABASE_URL is not set');
  const pool = await ownDatabase(t);
  await pool.query(
    "INSERT INTO sources (id, name) VALUES ('hacker-news', 'HN'), ('dev-to', 'dev')",
  );
  const item = (url: string, title: string, score: number) => ({
    url,
    title,
    author: null,
    publishedAt: hoursAgo(1),
    score,
    comments: null,
    tags: [],
  });
  await saveItems(pool, 'hacker-news', [
    item('https://a.example/db', 'Fresh launch of a new database engine', 200),
    item('https://a.example/tea', 'Unrelated post about tea', 10),
  ]);
  assert.equal(await refreshStories(pool, NOW), 2);
  const before = await topStories(pool);
  assert.equal(before[0].title, 'Fresh launch of a new database engine');
  await saveItems(pool, 'dev-to', [
    item('https://b.example/db', 'Fresh launch of a new database engine!', 20),
  ]);
  assert.equal(await refreshStories(pool, NOW), 2);
  assert.equal(await refreshStories(pool, NOW), 2);
  const after = await topStories(pool);
  assert.equal(after.length, 2);
  assert.equal(Number(after[0].id), Number(before[0].id));
  assert.equal(after[0].sourceCount, 2);
  assert.ok(after[0].hotScore > before[0].hotScore);
  const orphans = await pool.query(
    'SELECT count(*)::int AS n FROM articles WHERE story_id IS NULL',
  );
  assert.equal(orphans.rows[0].n, 0);
});
