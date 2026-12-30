import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';

import { Pool } from 'pg';

import { tools } from '../src/ai-tools.js';
import { createApp } from '../src/app.js';
import { briefingQueue, DEFAULT_BRIEFING_CRON } from '../src/briefing/queue.js';
import { makeBriefing, PER_TOPIC, readBriefing } from '../src/briefing/store.js';
import type { JobInfo } from '../src/standard/jobs.js';
import { listen } from './listen.js';

type Answer = { briefing: { day: string; notified: boolean; topics: { dev: unknown[] } } | null };

// The morning briefing, its page route and the today_summary tool (#7). Made-up stories only.

const info: JobInfo = { id: 'j', queue: 'briefing', attempt: 1, requestId: null };
const quiet = () => undefined;

async function ownDatabase(t: TestContext) {
  const source = new URL(process.env.TEST_DATABASE_URL ?? '');
  const name = `briefing_test_${process.pid}_${randomBytes(4).toString('hex')}`;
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
    '015_briefings.sql',
    '031_morning_briefs.sql',
  ]) {
    await pool.query(
      readFileSync(join(import.meta.dirname, '../../database/migrations', file), 'utf8'),
    );
  }
  await pool.query(
    "INSERT INTO sources (id, name) VALUES ('hacker-news', 'Hacker News'), ('cisa-kev', 'CISA KEV')",
  );
  // Five developer stories (hotter first) and one security story.
  for (let i = 1; i <= 6; i++) {
    const story = await pool.query<{ id: number }>(
      'INSERT INTO stories (title, url, hot_score) VALUES ($1, $2, $3) RETURNING id',
      [`Story ${i}`, `https://a.example/${i}`, 20 - i],
    );
    await pool.query(
      'INSERT INTO articles (source_id, url, url_key, title, story_id) VALUES ($1, $2, $3, $4, $5)',
      [
        i === 6 ? 'cisa-kev' : 'hacker-news',
        `https://a.example/${i}`,
        `a.example/${i}`,
        `Story ${i}`,
        story.rows[0].id,
      ],
    );
  }
  await pool.query(
    `INSERT INTO story_summaries (story_id, url_key, summary_ko, tags, model, tokens)
     VALUES (1, 'a.example/1', '첫 번째 요약', '[]', 'shared-ai', 10)`,
  );
  return pool;
}

test('the briefing keeps three stories a topic, once a day, and its job pushes only until delivered', async (t) => {
  if (!process.env.TEST_DATABASE_URL) return t.skip('TEST_DATABASE_URL is not set');
  const pool = await ownDatabase(t);
  assert.equal(await readBriefing(pool, null), null);

  const first = await makeBriefing(pool);
  assert.equal(first.topics.dev.length, PER_TOPIC);
  assert.deepEqual(
    first.topics.dev.map((s) => s.title),
    ['Story 1', 'Story 2', 'Story 3'],
  );
  assert.equal(first.topics.dev[0].summary, '첫 번째 요약');
  assert.deepEqual(
    first.topics.security.map((s) => s.title),
    ['Story 6'],
  );
  assert.deepEqual(first.topics.economy, []);
  // The same day keeps the first briefing, even when a hotter story appears.
  await pool.query("UPDATE stories SET hot_score = 100 WHERE title = 'Story 5'");
  const again = await makeBriefing(pool);
  assert.deepEqual(again.topics, first.topics);

  // No push channel: stored only. A failing push throws (the job retries); a delivered push is recorded once.
  const noChannel = briefingQueue(pool, quiet);
  assert.deepEqual(await noChannel.handler({}, info), {
    day: first.day,
    pushed: false,
    reason: 'no push channel',
  });
  let sent = 0;
  const failing = briefingQueue(pool, quiet, { notify: () => Promise.resolve('failed') });
  await assert.rejects(() => failing.handler({}, info), /not delivered/);
  // Nobody subscribed: the job ends well, and a device that subscribes later still gets the briefing of the day.
  const lines: Record<string, unknown>[] = [];
  const nobody = briefingQueue(pool, (line) => lines.push(line), {
    notify: () => Promise.resolve('no-device'),
  });
  assert.deepEqual(await nobody.handler({}, info), {
    day: first.day,
    pushed: false,
    reason: 'no subscribed device',
  });
  assert.ok(lines.every((line) => line.level !== 'error'));
  assert.equal((await readBriefing(pool, first.day))?.notified, false);
  const working = briefingQueue(pool, quiet, {
    notify: () => {
      sent++;
      return Promise.resolve('delivered');
    },
  });
  assert.deepEqual(await working.handler({}, info), { day: first.day, pushed: true });
  assert.deepEqual(await working.handler({}, info), {
    day: first.day,
    pushed: false,
    reason: 'already pushed',
  });
  assert.equal(sent, 1);
  assert.equal((await readBriefing(pool, first.day))?.notified, true);
});

test('a briefing stored without any story is filled in and pushed by a later run that day', async (t) => {
  if (!process.env.TEST_DATABASE_URL) return t.skip('TEST_DATABASE_URL is not set');
  const pool = await ownDatabase(t);
  // No story belongs to a topic while the articles have none.
  await pool.query('CREATE TABLE kept AS SELECT id, story_id FROM articles');
  await pool.query('UPDATE articles SET story_id = NULL');
  const sent: string[] = [];
  const queue = briefingQueue(pool, quiet, {
    notify: (briefing) => {
      const first = briefing.topics.dev[0];
      if (!first) return Promise.resolve('no-story');
      sent.push(first.title);
      return Promise.resolve('delivered');
    },
  });
  const empty = (await queue.handler({}, info)) as { day: string };
  assert.deepEqual(empty, { day: empty.day, pushed: false, reason: 'no story' });
  assert.equal((await readBriefing(pool, empty.day))?.notified, false);

  await pool.query('UPDATE articles a SET story_id = k.story_id FROM kept k WHERE k.id = a.id');
  assert.deepEqual(await queue.handler({}, info), { day: empty.day, pushed: true });
  assert.deepEqual(sent, ['Story 1']);
  const filled = (await readBriefing(pool, empty.day))!;
  assert.equal(filled.topics.dev.length, PER_TOPIC);
  assert.equal(filled.notified, true);
});

test('the briefing route and the today_summary tool answer', async (t) => {
  if (!process.env.TEST_DATABASE_URL) return t.skip('TEST_DATABASE_URL is not set');
  const pool = await ownDatabase(t);
  const server = await listen(createApp(pool));
  t.after(() => void server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const get = async (path: string) => {
    const res = await fetch(base + path);
    return { status: res.status, body: (await res.json()) as Answer };
  };
  assert.deepEqual((await get('/api/briefing')).body, { briefing: null });
  await makeBriefing(pool);
  const latest = (await get('/api/briefing')).body.briefing!;
  assert.equal(latest.topics.dev.length, 3);
  assert.equal((await get(`/api/briefing?day=${latest.day}`)).body.briefing?.day, latest.day);
  assert.equal((await get('/api/briefing?day=yesterday')).status, 400);

  const tool = tools.find((candidate) => candidate.name === 'today_summary')!;
  const outcome = await tool.run({}, { db: pool, caller: { owner: 'o', client: 'c', scopes: [] } });
  const topics = (outcome.result as { topics: Record<string, { title: string }[]> }).topics;
  assert.equal(topics.dev.length, 3);
  assert.equal(tool.access, 'read');
});

test('the default briefing time is 07:30', () => {
  assert.equal(DEFAULT_BRIEFING_CRON, '30 7 * * *');
});
