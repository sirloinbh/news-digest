import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';

import { Pool } from 'pg';

import {
  type AskAi,
  JobOff,
  LimitReached,
  ServiceUnavailable,
  SummaryFailed,
} from '../src/ai/shared-ai.js';
import { createApp } from '../src/app.js';
import type { Http } from '../src/collect/types.js';
import { longArticles } from '../src/deep-read/articles.js';
import { writeDeepReads } from '../src/deep-read/job.js';
import { type DeepReadWeek, readWeek } from '../src/deep-read/store.js';
import { listen } from './listen.js';

// The weekly deep read (#198). dev.to and shared-ai are fakes: no test makes a network call.

const quiet = () => undefined;
const post = (id: number, more: object = {}) => ({
  id,
  title: `Post ${id}`,
  url: `https://dev.to/u${id}/post-${id}`,
  reading_time_minutes: 10,
  public_reactions_count: 100 - id,
  tag_list: ['rust'],
  ai_disclosure_level: 'no_ai',
  user: { name: `User ${id}`, username: `u${id}` },
  ...more,
});

/** dev.to with these posts. The text of a post is long unless `short` names it. */
function fakeHttp(posts: object[], short: number[] = []) {
  const urls: string[] = [];
  const http: Http = {
    get(url) {
      urls.push(url);
      const id = /articles\/(\d+)$/.exec(url)?.[1];
      const body = id
        ? {
            body_markdown: `Text of ${id}. ${'x'.repeat(short.includes(Number(id)) ? 10 : 90_000)}`,
          }
        : posts;
      return Promise.resolve({
        status: 200,
        body: JSON.stringify(body),
        etag: null,
        lastModified: null,
      });
    },
  };
  return { http, urls };
}

function fakeAi(answer: (call: number) => string | Error = (n) => `Notes ${n}`) {
  const prompts: string[] = [];
  const jobs = new Set<string>();
  const ai: AskAi = {
    ask(job, prompt) {
      jobs.add(job);
      prompts.push(prompt);
      const result = answer(prompts.length);
      return typeof result === 'string'
        ? Promise.resolve({ text: result, tokens: 5 })
        : Promise.reject(result);
    },
  };
  return { ai, prompts, jobs };
}

test('only long technical posts are picked, best first, one an author', async () => {
  const { http } = fakeHttp([
    post(1),
    post(2, { reading_time_minutes: 3 }),
    post(3, { tag_list: ['rust', 'discuss'] }),
    post(4, { tag_list: ['sentrychallenge'] }),
    post(5, { ai_disclosure_level: 'fully_autonomous' }),
    post(6, { user: { name: 'User 1', username: 'u1' } }),
    post(7, { url: 'https://evil.example/x' }),
    { broken: true },
    post(8, { tag_list: ['typescript'] }),
    post(9),
  ]);
  const ids = async (stack: string[]) => (await longArticles(http, stack)).map((a) => a.id);
  assert.deepEqual(await ids([]), [1, 8, 9]);
  // A keyword of my stack puts its post first.
  assert.deepEqual(await ids(['TypeScript']), [8, 1, 9]);
});

async function ownDatabase(t: TestContext) {
  const source = new URL(process.env.TEST_DATABASE_URL ?? '');
  const name = `deep_test_${process.pid}_${randomBytes(4).toString('hex')}`;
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
  for (const file of ['017_feed_settings.sql', '033_deep_reads.sql'])
    await pool.query(
      readFileSync(join(import.meta.dirname, '../../database/migrations', file), 'utf8'),
    );
  return pool;
}

const posts = Array.from({ length: 12 }, (_, i) => post(i + 1));

test('five articles a week get notes, never the same one twice, and no text is stored', async (t) => {
  if (!process.env.TEST_DATABASE_URL) return t.skip('TEST_DATABASE_URL is not set');
  const pool = await ownDatabase(t);
  const { http } = fakeHttp(posts, [2]);
  const { ai, prompts, jobs } = fakeAi((n) => `Notes ${n} with [a link](https://evil.example/x)`);
  assert.deepEqual(await writeDeepReads(pool, ai, http, quiet), { made: 5, stopped: 'done' });
  assert.deepEqual([...jobs], ['news-digest-deep-read']);
  assert.equal(prompts.length, 5);
  // Post 2 has too little text. A long text is cut to what one message may hold.
  assert.ok(!prompts.some((prompt) => prompt.includes('Post 2')));
  assert.ok(prompts.every((prompt) => prompt.length < 60_000 && prompt.includes('Text of')));
  const week = (await readWeek(pool, null))!;
  assert.deepEqual(
    week.articles.map((a) => a.title),
    ['Post 1', 'Post 3', 'Post 4', 'Post 5', 'Post 6'],
  );
  assert.equal(week.articles[0].notes, 'Notes 1 with a link');
  assert.doesNotMatch(JSON.stringify(week), /Text of|evil/);
  // The same week is complete: neither dev.to nor shared-ai is asked again.
  const again = fakeHttp(posts);
  assert.deepEqual(await writeDeepReads(pool, ai, again.http, quiet), { made: 0, stopped: 'done' });
  assert.equal(again.urls.length, 0);
  // The next week goes on with other articles.
  await pool.query('UPDATE deep_reads SET week = week - 7');
  await writeDeepReads(pool, ai, http, quiet);
  const next = (await readWeek(pool, null))!;
  assert.equal(next.articles[0].title, 'Post 7');
  assert.ok(next.older && next.older < next.week);
  assert.equal(next.newer, null);

  const server = await listen(createApp(pool));
  t.after(() => void server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/deep-reads`;
  const get = async (query = '') => {
    const response = await fetch(base + query);
    return {
      status: response.status,
      body: (await response.json()) as { deepRead: DeepReadWeek | null },
    };
  };
  assert.equal((await get()).body.deepRead?.week, next.week);
  const older = (await get(`?week=${next.older}`)).body.deepRead;
  assert.equal(older?.newer, next.week);
  assert.equal((await get('?week=2020-01-01')).body.deepRead, null);
  assert.equal((await get('?week=2026-13-40')).status, 400);
});

test('the switch, the cap, an unusable answer and an outage', async (t) => {
  if (!process.env.TEST_DATABASE_URL) return t.skip('TEST_DATABASE_URL is not set');
  const pool = await ownDatabase(t);
  const { http } = fakeHttp(posts);
  const off = fakeAi(() => new JobOff('x'));
  assert.deepEqual(await writeDeepReads(pool, off.ai, http, quiet), { made: 0, stopped: 'off' });
  assert.equal(off.prompts.length, 1);
  // The cap is reached after one article, whose notes stay.
  const capped = fakeAi((n) => (n === 1 ? 'One' : new LimitReached()));
  assert.deepEqual(await writeDeepReads(pool, capped.ai, http, quiet), {
    made: 1,
    stopped: 'limit',
  });
  // An outage reaches the job runner; the next run makes the four that are left.
  const down = fakeAi(() => new ServiceUnavailable('down'));
  await assert.rejects(writeDeepReads(pool, down.ai, http, quiet), ServiceUnavailable);
  // Unusable answers are paid for, so a run makes at most six requests.
  const bad = fakeAi(() => new SummaryFailed('cut off', 100));
  assert.deepEqual(await writeDeepReads(pool, bad.ai, http, quiet), { made: 0, stopped: 'done' });
  assert.equal(bad.prompts.length, 6);
  const rest = fakeAi();
  assert.deepEqual(await writeDeepReads(pool, rest.ai, http, quiet), { made: 4, stopped: 'done' });
});
