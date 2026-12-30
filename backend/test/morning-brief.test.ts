import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';

import { Pool } from 'pg';

import { linkStories, makeBrief, readBrief } from '../src/ai/morning-brief.js';
import { type AskAi, createSharedAi, JobOff, SummaryFailed } from '../src/ai/shared-ai.js';
import { createApp } from '../src/app.js';
import { makeBriefing } from '../src/briefing/store.js';
import { listen } from './listen.js';

// The written morning brief (#199). shared-ai is a fake: no test makes a network call.

const quiet = () => undefined;

async function ownDatabase(t: TestContext) {
  const source = new URL(process.env.TEST_DATABASE_URL ?? '');
  const name = `brief_test_${process.pid}_${randomBytes(4).toString('hex')}`;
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
    await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await admin.end();
  });
  for (const file of [
    '003_articles.sql',
    '004_stories.sql',
    '027_articles_per_source.sql',
    '011_summaries.sql',
    '014_story_state.sql',
    '017_feed_settings.sql',
    '019_held_securities.sql',
    '015_briefings.sql',
    '031_morning_briefs.sql',
  ])
    await pool.query(
      readFileSync(join(import.meta.dirname, '../../database/migrations', file), 'utf8'),
    );
  await pool.query(
    `INSERT INTO sources (id, name) VALUES ('hacker-news', 'Hacker News'), ('cisa-kev', 'CISA KEV'),
       ('naver-news', 'Naver'), ('hankyung-economy', 'Hankyung')`,
  );
  return pool;
}

async function addStory(pool: Pool, title: string, sources: string[], hot = 1) {
  const url = `https://a.example/${encodeURIComponent(title)}`;
  const story = await pool.query<{ id: string }>(
    'INSERT INTO stories (title, url, hot_score) VALUES ($1, $2, $3) RETURNING id',
    [title, url, hot],
  );
  for (const source of sources)
    await pool.query(
      'INSERT INTO articles (source_id, url, url_key, title, story_id) VALUES ($1, $2, $3, $4, $5)',
      [source, url, url, title, story.rows[0].id],
    );
}

function fakeAi(answer: string | Error) {
  const asked: { job: string; prompt: string }[] = [];
  const ai: AskAi = {
    ask(job, prompt) {
      asked.push({ job, prompt });
      return typeof answer === 'string'
        ? Promise.resolve({ text: answer, tokens: 5 })
        : Promise.reject(answer);
    },
  };
  return { ai, asked };
}

test('story numbers become links to the stories, and no other link survives', () => {
  const stories = [
    { url: 'https://a.example/x_(y)', sources: ['Hacker News', 'Lobsters'] },
    { url: 'https://b.example/', sources: [] },
  ];
  assert.equal(
    linkStories('One [1]. Both [1, 2]. None [9].', stories),
    'One ([Hacker News](https://a.example/x_%28y%29)). Both ([Hacker News](https://a.example/x_%28y%29)) ([source](https://b.example/)). None .',
  );
  assert.equal(
    linkStories('See [this](https://evil.example) and [2](https://evil.example).', stories),
    'See this and ([source](https://b.example/)).',
  );
});

test('the brief is written once a day from fresh stories, without the blocked sources', async (t) => {
  if (!process.env.TEST_DATABASE_URL) return t.skip('TEST_DATABASE_URL is not set');
  const pool = await ownDatabase(t);
  await addStory(pool, 'Rust 2', ['hacker-news'], 9);
  await addStory(pool, 'CVE one', ['cisa-kev', 'hacker-news'], 8);
  await addStory(pool, 'Rates only on Naver', ['naver-news'], 7);
  await addStory(pool, 'Rates on both', ['naver-news', 'hankyung-economy'], 6);
  await addStory(pool, 'Old news', ['hacker-news'], 5);
  await pool.query(
    "UPDATE stories SET first_seen_at = now() - interval '3 days' WHERE title = 'Old news'",
  );
  const { ai, asked } = fakeAi('## 오늘의 핵심\n- Rust 2 [1]');
  assert.deepEqual(await makeBrief(pool, ai, quiet), { made: true });
  assert.equal(asked[0].job, 'news-digest-brief');
  const { prompt } = asked[0];
  assert.match(prompt, /\[1\] Developer \| Rust 2 \| Hacker News/);
  assert.equal(prompt.split('CVE one').length, 2, 'a story of two topics is sent once');
  assert.doesNotMatch(prompt, /Rates|Naver|Old news/);

  assert.deepEqual(await makeBrief(pool, ai, quiet), { made: false, reason: 'exists' });
  assert.equal(asked.length, 1);

  // The page gets the brief with the briefing of the same day.
  const { day } = await makeBriefing(pool);
  assert.match(
    (await readBrief(pool, day))!.text,
    /Rust 2 \(\[Hacker News\]\(https:\/\/a\.example/,
  );
  const server = await listen(createApp(pool));
  t.after(() => void server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const get = async () =>
    (await (await fetch(`${base}/api/briefing`)).json()) as {
      briefing: { brief: { text: string } | null };
    };
  assert.match((await get()).briefing.brief!.text, /오늘의 핵심/);
  // A day later the stories of the last brief are not sent again, and without a new one nobody is asked.
  await pool.query('UPDATE morning_briefs SET day = day - 1');
  assert.equal((await get()).briefing.brief, null);
  assert.deepEqual(await makeBrief(pool, ai, quiet), { made: false, reason: 'no-story' });
  await addStory(pool, 'Go 2', ['hacker-news']);
  assert.deepEqual(await makeBrief(pool, ai, quiet), { made: true });
  assert.match(asked[1].prompt, /Go 2/);
  assert.doesNotMatch(asked[1].prompt, /Rust 2/);
});

test('the switch and the cap of shared-ai end the run quietly; an unusable answer is tried again', async (t) => {
  if (!process.env.TEST_DATABASE_URL) return t.skip('TEST_DATABASE_URL is not set');
  const pool = await ownDatabase(t);
  await addStory(pool, 'Rust 2', ['hacker-news']);
  assert.deepEqual(await makeBrief(pool, fakeAi(new JobOff('x')).ai, quiet), {
    made: false,
    reason: 'off',
  });
  // The real client over a fake HTTP answer with the limit event of shared-ai.
  const capped = createSharedAi({
    baseUrl: 'http://ai.test',
    token: 't',
    fetchImpl: (async () =>
      new Response('data: {"type":"limit","scope":"caller","message":"x"}\n\n')) as typeof fetch,
  });
  const events: unknown[] = [];
  assert.deepEqual(await makeBrief(pool, capped, (line) => events.push(line.event)), {
    made: false,
    reason: 'limit',
  });
  assert.deepEqual(events, ['brief_limit_reached']);
  await assert.rejects(makeBrief(pool, fakeAi(' ').ai, quiet), SummaryFailed);
  assert.equal((await pool.query('SELECT 1 FROM morning_briefs')).rowCount, 0);
});
