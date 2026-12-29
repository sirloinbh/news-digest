import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';

import { Pool } from 'pg';

import { pruneQueue, RETENTION_DAYS } from '../src/collect/prune.js';
import { listFeed } from '../src/feed/store.js';

// The time window of the feed and the daily prune (#119). Made-up stories only.

async function ownDatabase(t: TestContext) {
  const source = new URL(process.env.TEST_DATABASE_URL ?? '');
  const name = `prune_test_${process.pid}_${randomBytes(4).toString('hex')}`;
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
    '029_stories_day_idx.sql',
  ]) {
    await pool.query(
      readFileSync(join(import.meta.dirname, '../../database/migrations', file), 'utf8'),
    );
  }
  await pool.query("INSERT INTO sources (id, name) VALUES ('hacker-news', 'Hacker News')");
  return pool;
}

/** A story published `age` days ago, with one article per entry of `seen` (days since the source listed it). */
async function addStory(pool: Pool, title: string, age: number, seen: number[]) {
  const story = await pool.query<{ id: number }>(
    `INSERT INTO stories (title, url, hot_score, published_at)
     VALUES ($1, 'https://a.example', 1, now() - make_interval(days => $2::int)) RETURNING id`,
    [title, age],
  );
  const id = Number(story.rows[0].id);
  for (const [i, days] of seen.entries()) {
    const key = `a.example/${title.replaceAll(' ', '-')}/${i}`;
    await pool.query(
      `INSERT INTO articles (source_id, url, url_key, title, story_id, last_seen_at)
       VALUES ('hacker-news', $1, $2, $3, $4, now() - make_interval(days => $5::int))`,
      [`https://${key}`, key, title, id, days],
    );
  }
  return id;
}

const base = {
  topic: 'dev' as const,
  q: '',
  bookmarked: false,
  unread: false,
  limit: 30,
  offset: 0,
};

test('the feed shows the last week; the search and the bookmarks also find older stories', async (t) => {
  if (!process.env.TEST_DATABASE_URL) return t.skip('TEST_DATABASE_URL is not set');
  const pool = await ownDatabase(t);
  await addStory(pool, 'New release', 6, [6]);
  const old = await addStory(pool, 'Old release', 8, [8]);
  const titles = async (query: object) =>
    (await listFeed(pool, { ...base, ...query })).map((item) => item.title).sort();
  assert.deepEqual(await titles({}), ['New release']);
  assert.deepEqual(await titles({ unread: true }), ['New release']);
  assert.deepEqual(await titles({ q: 'release' }), ['New release', 'Old release']);
  await pool.query('INSERT INTO story_state (story_id, bookmarked_at) VALUES ($1, now())', [old]);
  assert.deepEqual(await titles({ bookmarked: true }), ['Old release']);
});

test('the prune deletes old stories with everything that hangs on them, and keeps bookmarked ones', async (t) => {
  if (!process.env.TEST_DATABASE_URL) return t.skip('TEST_DATABASE_URL is not set');
  const pool = await ownDatabase(t);
  const over = RETENTION_DAYS + 1;
  const old = await addStory(pool, 'Old and read', over, [over, over]);
  const saved = await addStory(pool, 'Old but bookmarked', over, [over]);
  await addStory(pool, 'Old but still listed', over, [over, 1]);
  await addStory(pool, 'Almost old', RETENTION_DAYS - 1, [RETENTION_DAYS - 1]);
  await pool.query(
    'INSERT INTO story_state (story_id, read_at, bookmarked_at) VALUES ($1, now(), NULL), ($2, NULL, now())',
    [old, saved],
  );
  await pool.query(
    `INSERT INTO story_summaries (story_id, url_key, summary_ko, model, tokens)
     VALUES ($1, 'a.example/old', '요약', 'shared-ai', 1)`,
    [old],
  );
  await pool.query(
    `INSERT INTO articles (source_id, url, url_key, title, last_seen_at)
     VALUES ('hacker-news', 'https://b.example/1', 'b.example/1', 'No story, old', now() - make_interval(days => $1::int)),
            ('hacker-news', 'https://b.example/2', 'b.example/2', 'No story, new', now())`,
    [over],
  );

  const queue = pruneQueue(pool, () => undefined);
  const job = { id: '1', queue: queue.name, attempt: 1, requestId: null };
  assert.deepEqual(await queue.handler({}, job), { stories: 1, articles: 3 });
  const stories = await pool.query<{ title: string }>('SELECT title FROM stories ORDER BY title');
  assert.deepEqual(
    stories.rows.map((row) => row.title),
    ['Almost old', 'Old but bookmarked', 'Old but still listed'],
  );
  const count = async (table: string) => (await pool.query(`SELECT 1 FROM ${table}`)).rowCount;
  // One article each of the bookmarked and the almost old story, both of the listed one, and the new one.
  assert.equal(await count('articles'), 5);
  assert.equal(await count('story_summaries'), 0);
  assert.equal(await count('story_state'), 1);
  // Nothing is left to delete on a second run.
  assert.deepEqual(await queue.handler({}, job), { stories: 0, articles: 0 });
});
