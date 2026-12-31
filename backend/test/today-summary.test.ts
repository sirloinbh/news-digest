import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';

import { Pool } from 'pg';

import { tools } from '../src/ai-tools.js';
import { formatTodaySummary, todaySummary } from '../src/today-summary.js';

// The today_summary tool (#213): the five fields of project-standards docs/ai-tools.md, counts only. Made-up rows only.

async function ownDatabase(t: TestContext) {
  const source = new URL(process.env.TEST_DATABASE_URL ?? '');
  const name = `today_test_${process.pid}_${randomBytes(4).toString('hex')}`;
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
  for (const file of ['003_articles.sql', '004_stories.sql', '005_job_postings.sql']) {
    await pool.query(
      readFileSync(join(import.meta.dirname, '../../database/migrations', file), 'utf8'),
    );
  }
  await pool.query(
    "INSERT INTO sources (id, name) VALUES ('hacker-news', 'HN'), ('cisa-kev', 'KEV'), ('dart-disclosures', 'DART'), ('jobs', 'Jobs')",
  );
  return pool;
}

test('no figures give the empty line, and the largest figures stay within the limits', () => {
  assert.deepEqual(
    formatTodaySummary('2026-12-31', { stories: 0, dev: 0, security: 0, economy: 0, jobs: 0 }),
    {
      date: '2026-12-31',
      headline: 'Nothing recorded today',
      items: [],
      empty: true,
      path: '/briefing',
    },
  );
  const n = 1_234_567;
  const big = formatTodaySummary('2026-12-31', {
    stories: n,
    dev: n,
    security: n,
    economy: n,
    jobs: n,
  });
  assert.ok(big.headline.length <= 80);
  assert.equal(big.items.length, 4);
  assert.equal(big.items[0].value, '1,234,567');
});

test('today_summary counts the stories and job postings of one Seoul day', async (t) => {
  if (!process.env.TEST_DATABASE_URL) return t.skip('TEST_DATABASE_URL is not set');
  const pool = await ownDatabase(t);
  const story = async (key: string, publishedAt: string | null, sources: string[]) => {
    const { rows } = await pool.query<{ id: number }>(
      "INSERT INTO stories (title, url, published_at, first_seen_at) VALUES ('Secret title', $1, $2, '2026-12-30T03:00:00Z') RETURNING id",
      [`https://a.example/${key}`, publishedAt],
    );
    for (const source of sources) {
      await pool.query(
        "INSERT INTO articles (source_id, url, url_key, title, story_id) VALUES ($1, $2, $3, 'Secret title', $4)",
        [source, `https://a.example/${key}/${source}`, `a.example/${key}/${source}`, rows[0].id],
      );
    }
  };
  // The first and the last minute of 30 December in Seoul, and one minute outside on each side.
  await story('first', '2026-12-29T15:00:00Z', ['hacker-news']);
  await story('last', '2026-12-30T14:59:00Z', ['hacker-news', 'cisa-kev']);
  await story('before', '2026-12-29T14:59:00Z', ['dart-disclosures']);
  await story('after', '2026-12-30T15:00:00Z', ['dart-disclosures']);
  // Without a date the day it was found counts. A story that lost its articles is on no screen.
  await story('undated', null, ['dart-disclosures']);
  await story('bare', '2026-12-30T01:00:00Z', []);
  await pool.query(
    `INSERT INTO job_postings (source_id, external_id, url, title, company, first_seen_at, closed_at) VALUES
       ('jobs', '1', 'https://j.example/1', 'Secret title', 'C', '2026-12-30T01:00:00Z', NULL),
       ('jobs', '2', 'https://j.example/2', 'Secret title', 'C', '2026-12-30T01:00:00Z', now()),
       ('jobs', '3', 'https://j.example/3', 'Secret title', 'C', '2026-12-28T01:00:00Z', NULL)`,
  );

  assert.deepEqual(await todaySummary(pool, '2026-12-30'), {
    date: '2026-12-30',
    headline: '3 new stories, 1 new job posting',
    items: [
      { label: 'Developer', value: '2' },
      { label: 'Security', value: '1' },
      { label: 'Economy', value: '1' },
      { label: 'Job postings', value: '1' },
    ],
    empty: false,
    path: '/briefing',
  });

  // Without a date the tool answers for today in Seoul.
  const tool = tools.find((candidate) => candidate.name === 'today_summary')!;
  const run = async (input: { date?: string }) =>
    (await tool.run(input, { db: pool, caller: { owner: 'o', client: 'c', scopes: [] } })).result;
  const { rows } = await pool.query<{ day: string }>(
    "SELECT to_char(now() AT TIME ZONE 'Asia/Seoul', 'YYYY-MM-DD') AS day",
  );
  assert.equal(((await run({})) as { date: string }).date, rows[0].day);
  assert.deepEqual(await run({ date: '2020-01-01' }), {
    date: '2020-01-01',
    headline: 'Nothing recorded today',
    items: [],
    empty: true,
    path: '/briefing',
  });
});
