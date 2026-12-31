import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';

import { Pool } from 'pg';

import {
  createSharedAi,
  JobOff,
  LimitReached,
  parseSummary,
  readEvents,
  ServiceUnavailable,
  type SharedAi,
  SummaryFailed,
} from '../src/ai/shared-ai.js';
import { callsBy, summarizeTop, summaryQueue } from '../src/ai/summaries.js';

// Summaries through shared-ai (#5). shared-ai is replaced by a fake: CI makes no network calls.

const sse = (...events: object[]) => events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('');
const quiet = () => undefined;

test('readEvents joins the text events and ends on a limit or an error event', () => {
  assert.equal(
    readEvents(
      sse({ type: 'start' }, { type: 'text', delta: 'ab' }, { type: 'text', delta: 'cd' }),
    ),
    'abcd',
  );
  assert.throws(() => readEvents(sse({ type: 'limit', message: 'x' })), LimitReached);
  assert.throws(() => readEvents(sse({ type: 'error', message: 'x' })), /could not answer/);
});

test('parseSummary accepts JSON inside a code fence, trims tags and refuses an empty summary', () => {
  const parsed = parseSummary(
    '```json\n{"summary":"한 줄\\n두 줄","tags":["Rust","DB","a","b"]}\n```',
  );
  assert.deepEqual(parsed, { summary: '한 줄\n두 줄', tags: ['rust', 'db', 'a'] });
  assert.equal(parseSummary('{"summary":"  ","tags":[]}'), null);
  assert.equal(parseSummary('no json here'), null);
});

test('the shared-ai client sends the bearer token and returns the parsed summary with an estimate', async () => {
  let seen:
    | { url: string; auth: string | null; body: { context: { app: string }; actingUser: string } }
    | undefined;
  const ai = createSharedAi({
    baseUrl: 'http://ai.test/',
    token: 'secret-token',
    fetchImpl: (async (url: string, init: RequestInit) => {
      seen = {
        url,
        auth: new Headers(init.headers).get('authorization'),
        body: JSON.parse(init.body as string),
      };
      return new Response(
        sse({ type: 'text', delta: '{"summary":"요약","tags":["db"]}' }, { type: 'done' }),
        { status: 200 },
      );
    }) as typeof fetch,
  });
  const result = await ai.summarize({
    title: 'A title',
    url: 'https://a.example/x',
    sources: ['HN'],
  });
  assert.equal(seen?.url, 'http://ai.test/api/service/chat');
  assert.equal(seen?.auth, 'Bearer secret-token');
  assert.equal(seen?.body.context.app, 'news-digest');
  assert.equal(seen?.body.actingUser, 'system');
  assert.equal(result.summary, '요약');
  assert.ok(result.tokens > 0);
});

test('the shared-ai client throws on a non-200 answer', async () => {
  const ai = createSharedAi({
    baseUrl: 'http://ai.test',
    token: 't',
    fetchImpl: (async () => new Response('no', { status: 401 })) as typeof fetch,
  });
  await assert.rejects(ai.summarize({ title: 't', url: 'https://a.example', sources: [] }), /401/);
});

test('the shared-ai client tells an outage apart from a refused request', async () => {
  const input = { title: 't', url: 'https://a.example', sources: [] };
  const client = (fetchImpl: () => Promise<Response>) =>
    createSharedAi({ baseUrl: 'http://ai.test', token: 't', fetchImpl: fetchImpl as typeof fetch });
  for (const status of [401, 429, 500, 503])
    await assert.rejects(
      client(async () => new Response('no', { status })).summarize(input),
      ServiceUnavailable,
    );
  await assert.rejects(
    client(() => Promise.reject(new TypeError('fetch failed'))).summarize(input),
    ServiceUnavailable,
  );
  await assert.rejects(
    client(async () => new Response('no', { status: 400 })).summarize(input),
    (error: unknown) => error instanceof SummaryFailed && error.tokens === 0,
  );
});

async function ownDatabase(t: TestContext) {
  const source = new URL(process.env.TEST_DATABASE_URL ?? '');
  const name = `sum_test_${process.pid}_${randomBytes(4).toString('hex')}`;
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
    '021_summary_failures.sql',
    '028_summary_usage.sql',
    '031_morning_briefs.sql',
    '032_summary_calls.sql',
  ]) {
    await pool.query(
      readFileSync(join(import.meta.dirname, '../../database/migrations', file), 'utf8'),
    );
  }
  await pool.query("INSERT INTO sources (id, name) VALUES ('s', 'Source S')");
  for (let i = 1; i <= 4; i++) {
    const story = await pool.query<{ id: number }>(
      'INSERT INTO stories (title, url, hot_score) VALUES ($1, $2, $3) RETURNING id',
      [`Story ${i}`, `https://a.example/${i}`, 10 - i],
    );
    await pool.query(
      "INSERT INTO articles (source_id, url, url_key, title, story_id) VALUES ('s', $1, $2, $3, $4)",
      [`https://a.example/${i}`, `a.example/${i}`, `Story ${i}`, story.rows[0].id],
    );
  }
  return pool;
}

const fakeAi = (tokens: number, calls: string[] = []): SharedAi => ({
  summarize(input) {
    calls.push(input.title);
    return Promise.resolve({
      summary: `요약 ${input.title}`,
      tags: ['x'],
      model: 'shared-ai',
      tokens,
    });
  },
});

test('top stories get a summary once, with the daily budget and the source names', async (t) => {
  if (!process.env.TEST_DATABASE_URL) return t.skip('TEST_DATABASE_URL is not set');
  const pool = await ownDatabase(t);
  const calls: string[] = [];
  const first = await summarizeTop(pool, fakeAi(100, calls), { dailyTokens: 10_000, log: quiet });
  assert.deepEqual(first, { made: 4, stopped: 'done' });
  assert.deepEqual(calls, ['Story 1', 'Story 2', 'Story 3', 'Story 4']);
  // A second run finds nothing new: nothing is summarized twice.
  assert.deepEqual(
    await summarizeTop(pool, fakeAi(100, calls), { dailyTokens: 10_000, log: quiet }),
    {
      made: 0,
      stopped: 'done',
    },
  );
  assert.equal(calls.length, 4);
});

test('a run stops when the daily budget is spent, and a failing story does not stop the others', async (t) => {
  if (!process.env.TEST_DATABASE_URL) return t.skip('TEST_DATABASE_URL is not set');
  const pool = await ownDatabase(t);
  // 1500 reserve + 1000 per call against 2000: one call fits, the second does not.
  const result = await summarizeTop(pool, fakeAi(1000), { dailyTokens: 2000, log: quiet });
  assert.deepEqual(result, { made: 1, stopped: 'budget' });
  const failing: SharedAi = {
    summarize(input) {
      return input.title === 'Story 2'
        ? Promise.reject(new SummaryFailed('boom', 0))
        : Promise.resolve({ summary: 's', tags: [], model: 'shared-ai', tokens: 1 });
    },
  };
  const next = await summarizeTop(pool, failing, { dailyTokens: 1_000_000, log: quiet });
  assert.equal(next.made, 2);
  const limited: SharedAi = { summarize: () => Promise.reject(new LimitReached()) };
  assert.equal(
    (await summarizeTop(pool, limited, { dailyTokens: 1_000_000, log: quiet })).stopped,
    'limit',
  );
});

test('an unusable answer carries the tokens it spent', async () => {
  const ai = createSharedAi({
    baseUrl: 'http://ai.test',
    token: 't',
    fetchImpl: (async () =>
      new Response(sse({ type: 'text', delta: 'not json at all' }), {
        status: 200,
      })) as typeof fetch,
  });
  await assert.rejects(
    ai.summarize({ title: 't', url: 'https://a.example', sources: [] }),
    (error: unknown) => error instanceof SummaryFailed && error.tokens > 0,
  );
});

test('failed calls count against the budget and a story is tried at most twice a day', async (t) => {
  if (!process.env.TEST_DATABASE_URL) return t.skip('TEST_DATABASE_URL is not set');
  const pool = await ownDatabase(t);
  const calls: string[] = [];
  const bad: SharedAi = {
    summarize(input) {
      calls.push(input.title);
      return Promise.reject(new SummaryFailed('unusable', 100));
    },
  };
  const options = { dailyTokens: 1_000_000, log: quiet };
  await summarizeTop(pool, bad, options);
  assert.equal(calls.length, 4);
  await summarizeTop(pool, bad, options);
  assert.equal(calls.length, 8);
  // Third run: every story has failed twice today, so shared-ai is not called.
  await summarizeTop(pool, bad, options);
  assert.equal(calls.length, 8);
  const wasted = await pool.query<{ tokens: number }>(
    'SELECT sum(tokens)::int AS tokens FROM summary_failures',
  );
  assert.equal(wasted.rows[0].tokens, 800);
  // The wasted tokens use up the budget: 800 spent + 1500 reserve does not fit in 2000.
  const result = await summarizeTop(pool, fakeAi(1), { dailyTokens: 2000, log: quiet });
  assert.equal(result.made, 0);
});

test('an outage of shared-ai stops the run and counts against no story', async (t) => {
  if (!process.env.TEST_DATABASE_URL) return t.skip('TEST_DATABASE_URL is not set');
  const pool = await ownDatabase(t);
  let calls = 0;
  const down = createSharedAi({
    baseUrl: 'http://ai.test',
    token: 't',
    fetchImpl: (async () => {
      calls++;
      return new Response('down', { status: 503 });
    }) as typeof fetch,
  });
  const options = { dailyTokens: 1_000_000, log: quiet };
  for (let run = 1; run <= 2; run++) {
    // The error reaches the job runner, which retries it: a 4xx or 5xx `status` on it would decide that instead.
    await assert.rejects(
      summarizeTop(pool, down, options),
      (error: object) => error instanceof ServiceUnavailable && !('status' in error),
    );
    assert.equal(calls, run);
  }
  assert.equal((await pool.query('SELECT 1 FROM summary_failures')).rowCount, 0);
  // The same stories get their summary on the first run after the service is back.
  assert.deepEqual(await summarizeTop(pool, fakeAi(1), options), { made: 4, stopped: 'done' });
});

test('a story that is merged away during the run does not end it, whether its call succeeds or fails', async (t) => {
  if (!process.env.TEST_DATABASE_URL) return t.skip('TEST_DATABASE_URL is not set');
  const pool = await ownDatabase(t);
  const calls: string[] = [];
  const logs: string[] = [];
  const remove = async (title: string) => {
    await pool.query('DELETE FROM articles WHERE title = $1', [title]);
    await pool.query('DELETE FROM stories WHERE title = $1', [title]);
  };
  const ai: SharedAi = {
    async summarize(input) {
      calls.push(input.title);
      if (input.title === 'Story 1') await remove('Story 1');
      if (input.title === 'Story 2') {
        await remove('Story 2');
        await remove('Story 3');
        throw new SummaryFailed('unusable', 100);
      }
      return { summary: 's', tags: [], model: 'shared-ai', tokens: 1 };
    },
  };
  const result = await summarizeTop(pool, ai, {
    dailyTokens: 1_000_000,
    log: (entry) => void logs.push(String(entry.event)),
  });
  assert.deepEqual(result, { made: 1, stopped: 'done' });
  // Story 3 was gone before its turn, so shared-ai was not asked about it.
  assert.deepEqual(calls, ['Story 1', 'Story 2', 'Story 4']);
  assert.deepEqual(logs, ['summary_story_gone', 'summary_failed']);
  // The daily total keeps the tokens of the two stories that are gone.
  const usage = await pool.query<{ tokens: number }>('SELECT tokens FROM summary_usage');
  assert.deepEqual(usage.rows, [{ tokens: 102 }]);
});

test('a summary made while its story was merged away is kept on the story that has the link now', async (t) => {
  if (!process.env.TEST_DATABASE_URL) return t.skip('TEST_DATABASE_URL is not set');
  const pool = await ownDatabase(t);
  const ai: SharedAi = {
    async summarize(input) {
      if (input.title === 'Story 1') {
        await pool.query('UPDATE articles SET story_id = 2 WHERE story_id = 1');
        await pool.query('DELETE FROM stories WHERE id = 1');
      }
      return { summary: `about ${input.title}`, tags: [], model: 'shared-ai', tokens: 1 };
    },
  };
  await summarizeTop(pool, ai, { dailyTokens: 1_000_000, log: quiet });
  const kept = await pool.query(
    'SELECT url_key, summary_ko FROM story_summaries WHERE story_id = 2',
  );
  assert.deepEqual(kept.rows, [{ url_key: 'a.example/1', summary_ko: 'about Story 1' }]);
});

test('the client asks for the summary job and knows a job that is off and an answer that was cut off', async () => {
  const input = { title: 't', url: 'https://a.example', sources: [] };
  let job: unknown;
  const client = (answer: () => Response) =>
    createSharedAi({
      baseUrl: 'http://ai.test',
      token: 't',
      fetchImpl: (async (_url: string, init: RequestInit) => {
        ({ job } = JSON.parse(init.body as string) as { job: unknown });
        return answer();
      }) as typeof fetch,
    });
  const off = () => new Response('{"error":"off","code":"job_off"}', { status: 403 });
  await assert.rejects(client(off).summarize(input), JobOff);
  assert.equal(job, 'news-digest-summary');
  // Another 403 is a problem of the service or its settings.
  const refused = () => new Response('{"error":"no"}', { status: 403 });
  await assert.rejects(client(refused).summarize(input), ServiceUnavailable);
  const cut = () =>
    new Response(
      sse(
        { type: 'text', delta: '{"summary":"a","tags":[]}' },
        { type: 'done', stopped: 'max_tokens' },
      ),
    );
  await assert.rejects(client(cut).summarize(input), SummaryFailed);
});

test('at most 20 summaries are asked for in a day, and a job that is off ends the run', async (t) => {
  if (!process.env.TEST_DATABASE_URL) return t.skip('TEST_DATABASE_URL is not set');
  const pool = await ownDatabase(t);
  const options = { dailyTokens: 1_000_000, log: quiet };
  const off: SharedAi = { summarize: () => Promise.reject(new JobOff('news-digest-summary')) };
  assert.deepEqual(await summarizeTop(pool, off, options), { made: 0, stopped: 'off' });
  assert.equal((await pool.query('SELECT 1 FROM summary_failures')).rowCount, 0);
  await pool.query(
    "INSERT INTO summary_usage (day, tokens, calls) VALUES ((now() AT TIME ZONE 'Asia/Seoul')::date, 10, 18)",
  );
  assert.deepEqual(await summarizeTop(pool, fakeAi(1), options), { made: 2, stopped: 'budget' });
  assert.deepEqual(await summarizeTop(pool, fakeAi(1), options), { made: 0, stopped: 'budget' });
});

test('the day has 12 calls for the brief, 4 more from noon and 4 more in the evening', () => {
  assert.deepEqual([0, 6, 7, 11, 12, 17, 18, 23].map(callsBy), [12, 12, 12, 12, 16, 16, 20, 20]);
  const queue = summaryQueue({} as Pool, fakeAi(1), { dailyTokens: 1, log: quiet });
  assert.equal(queue.schedule, '50 6,12,18 * * *');
});

test('the stories of the next brief get a summary, one topic after the other, up to the part of the day (#211)', async (t) => {
  if (!process.env.TEST_DATABASE_URL) return t.skip('TEST_DATABASE_URL is not set');
  const pool = await ownDatabase(t);
  await pool.query(
    "INSERT INTO sources (id, name) VALUES ('cisa-kev', 'CISA'), ('maeil-stock', 'Maeil'), ('naver-news', 'Naver')",
  );
  const add = async (source: string, title: string, hot: number) => {
    const url = `https://${source}.example/${encodeURIComponent(title)}`;
    const story = await pool.query<{ id: string }>(
      'INSERT INTO stories (title, url, hot_score) VALUES ($1, $2, $3) RETURNING id',
      [title, url, hot],
    );
    await pool.query(
      'INSERT INTO articles (source_id, url, url_key, title, story_id) VALUES ($1, $2, $2, $3, $4)',
      [source, url, title, story.rows[0].id],
    );
    return story.rows[0].id;
  };
  // Every developer story is hotter than these, as on the first morning on the server.
  await add('cisa-kev', 'Security 1', 0.2);
  await add('cisa-kev', 'Security 2', 0.1);
  await add('maeil-stock', 'Economy 1', 0.2);
  await add('naver-news', 'Naver only', 9);
  const inLastBrief = await add('s', 'In the last brief', 99);
  await pool.query(
    "INSERT INTO morning_briefs (day, body, story_ids) VALUES (current_date - 1, 'x', $1)",
    [[inLastBrief]],
  );
  const calls: string[] = [];
  const options = { dailyTokens: 1_000_000, log: quiet };
  assert.deepEqual(await summarizeTop(pool, fakeAi(1, calls), { ...options, maxCalls: 4 }), {
    made: 4,
    stopped: 'budget',
  });
  assert.deepEqual(calls, ['Story 1', 'Security 1', 'Economy 1', 'Story 2']);
  // The next part of the day goes on where the first one stopped.
  assert.deepEqual(await summarizeTop(pool, fakeAi(1, calls), { ...options, maxCalls: 6 }), {
    made: 2,
    stopped: 'budget',
  });
  assert.deepEqual(calls.slice(4), ['Security 2', 'Story 3']);
});
