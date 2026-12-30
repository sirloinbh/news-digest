import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';

import { Pool } from 'pg';

import { createApp } from '../src/app.js';
import type { Http, HttpResponse } from '../src/collect/types.js';
import { seoulDate } from '../src/jobs-postings/filters.js';
import { hnHiring } from '../src/jobs-postings/hn-hiring.js';
import { POSTING_ADAPTERS } from '../src/jobs-postings/index.js';
import { postingQueue } from '../src/jobs-postings/queue.js';
import { saramin } from '../src/jobs-postings/saramin.js';
import {
  listPostings,
  listUnnotifiedHighMatches,
  markNotified,
  readFilters,
  saveFilters,
  saveMatches,
  savePostings,
} from '../src/jobs-postings/store.js';
import type { Posting } from '../src/jobs-postings/types.js';
import { work24 } from '../src/jobs-postings/work24.js';
import { HttpError } from '../src/standard/http.js';
import { NonRetryable } from '../src/standard/jobs.js';
import { useDatabaseClock } from './database-clock.js';
import { listen } from './listen.js';

// Job posting adapters, filters and store (#16). Every answer here is a made-up fixture: CI makes no network calls.

const ok = (body: unknown): HttpResponse => ({
  status: 200,
  body: typeof body === 'string' ? body : JSON.stringify(body),
  etag: null,
  lastModified: null,
});
// Answers by the keyword in the query string, so the key never has to appear in a fixture name.
const byKeyword = (answers: Record<string, HttpResponse | Error>, seen: string[] = []): Http => ({
  get: (url) => {
    seen.push(url);
    const keyword =
      new URL(url).searchParams.get('keywords') ?? new URL(url).searchParams.get('keyword');
    const answer = answers[keyword ?? ''];
    if (!answer) return Promise.reject(new Error(`unexpected request ${keyword}`));
    return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
  },
});
const job = { id: '1', queue: 'q', attempt: 1, requestId: null };
const quiet = () => undefined;

const posting = (over: Partial<Posting> = {}): Posting => ({
  externalId: '1',
  url: 'https://jobs.example/1',
  title: 'Backend developer',
  company: 'Acme',
  location: '서울 강남구',
  experience: '경력 3년↑',
  experienceMin: 3,
  experienceMax: null,
  deadline: null,
  postedAt: null,
  ...over,
});

const SARAMIN = {
  jobs: {
    count: 2,
    total: '2',
    job: [
      {
        id: '501',
        url: 'https://www.saramin.co.kr/zf_user/jobs/relay/view?rec_idx=501',
        company: { detail: { name: 'Acme' } },
        position: {
          title: 'Node.js backend developer',
          location: { name: '서울 &gt; 강남구' },
          'experience-level': { code: 2, min: 3, max: 0, name: '경력' },
        },
        'posting-timestamp': '1764662400',
        'expiration-timestamp': '1767193200',
      },
      {
        id: 502,
        url: 'https://www.saramin.co.kr/zf_user/jobs/relay/view?rec_idx=502',
        company: { detail: { name: 'Beta' } },
        position: {
          title: 'Junior developer',
          'experience-level': { code: 1, min: 0, max: 0, name: '신입' },
        },
      },
    ],
  },
};

test('the Saramin adapter reads postings, converts the deadline to a Seoul date and sends the key', async () => {
  const seen: string[] = [];
  const result = await saramin.fetch(byKeyword({ node: ok(SARAMIN) }, seen), 'SECRET', ['node']);
  assert.equal(result.complete, true);
  assert.equal(new URL(seen[0]).searchParams.get('access-key'), 'SECRET');
  const [first, second] = result.postings;
  assert.equal(first.externalId, '501');
  assert.equal(first.company, 'Acme');
  assert.equal(first.location, '서울 > 강남구');
  assert.equal(first.deadline, '2026-01-01');
  assert.equal(first.postedAt?.toISOString(), '2025-12-02T08:00:00.000Z');
  assert.equal(first.experienceMin, 3);
  assert.equal(first.experienceMax, null);
  assert.equal(second.experienceMax, 0);
  assert.equal(second.location, null);
});

test('the Saramin adapter merges keywords, de-duplicates by id and reports an incomplete answer', async () => {
  const more = { jobs: { ...SARAMIN.jobs, total: '300' } };
  const result = await saramin.fetch(byKeyword({ a: ok(SARAMIN), b: ok(more) }), 'k', ['a', 'b']);
  assert.equal(result.postings.length, 2);
  assert.equal(result.complete, false);
});

const WORK24 = `<?xml version="1.0" encoding="UTF-8"?>
<wantedRoot>
  <total>2</total>
  <wanted>
    <wantedAuthNo>K150001</wantedAuthNo>
    <company>Gamma</company>
    <title>Java developer</title>
    <career>경력 2년 이상</career>
    <region>서울 서초구</region>
    <regDt>2026-12-01</regDt>
    <closeDt>2026-12-20</closeDt>
    <wantedInfoUrl>https://www.work24.go.kr/wk/a/b/1200/dtlEmpSrchView.do?wantedAuthNo=K150001</wantedInfoUrl>
  </wanted>
  <wanted>
    <wantedAuthNo>K150002</wantedAuthNo>
    <company>Delta</company>
    <title>New graduate developer</title>
    <career>신입</career>
    <closeDt>채용시까지</closeDt>
    <wantedInfoUrl>javascript:alert(1)</wantedInfoUrl>
  </wanted>
</wantedRoot>`;

test('the Work24 adapter reads postings and skips one without a usable link', async () => {
  const result = await work24.fetch(byKeyword({ java: ok(WORK24) }), 'SECRET', ['java']);
  assert.equal(result.postings.length, 1);
  const [only] = result.postings;
  assert.equal(only.externalId, 'K150001');
  assert.equal(only.experienceMin, 2);
  assert.equal(only.deadline, '2026-12-20');
  assert.equal(only.postedAt?.toISOString(), '2026-11-30T15:00:00.000Z');
  assert.equal(result.complete, true);
});

test('the Work24 adapter refuses an answer that is not a posting list', async () => {
  await assert.rejects(
    work24.fetch(byKeyword({ java: ok('<html>error</html>') }), 'k', ['java']),
    /not a posting list/,
  );
});

test('seoulDate gives the calendar day in Asia/Seoul', () => {
  assert.equal(seoulDate(1767193200), '2026-01-01');
});

// A recording stand-in for the database, to test the job without PostgreSQL.
function fakeDb(filters: unknown) {
  const queries: string[] = [];
  return {
    queries,
    db: {
      query: (text: string) => {
        queries.push(text.trim().split(/\s+/).slice(0, 3).join(' '));
        if (text.includes('FROM job_filters'))
          return Promise.resolve({ rows: filters ? [filters] : [] });
        return Promise.resolve({ rows: [], rowCount: 0 });
      },
    },
  };
}
const filterRow = { keywords: ['node'], region: null, experience_years: null };

test('without the key or without keywords the job does nothing and does not fail', async () => {
  const noKey = fakeDb(filterRow);
  const q1 = postingQueue(noKey.db as never, saramin, byKeyword({}), quiet, {});
  assert.deepEqual(await q1.handler({}, job), { skipped: 'no key' });
  assert.deepEqual(noKey.queries, []);
  const noWords = fakeDb({ ...filterRow, keywords: [] });
  const q2 = postingQueue(noWords.db as never, saramin, byKeyword({}), quiet, {
    SARAMIN_ACCESS_KEY: 'k',
  });
  assert.deepEqual(await q2.handler({}, job), { skipped: 'no keywords' });
});

test('a 4xx ends the job at once, and the key never reaches the stored error', async () => {
  const { db, queries } = fakeDb(filterRow);
  const http = byKeyword({ node: new HttpError(403, 'denied with SECRET inside') });
  const queue = postingQueue(db as never, saramin, http, quiet, { SARAMIN_ACCESS_KEY: 'SECRET' });
  await assert.rejects(queue.handler({}, job), (error) => {
    assert.ok(error instanceof NonRetryable);
    assert.equal(error.message.includes('SECRET'), false);
    return true;
  });
  assert.ok(queries.some((q) => q.startsWith('INSERT INTO sources')));
});

test('the key of every posting source reaches the API container and is read from SSM', () => {
  const root = join(import.meta.dirname, '../..');
  const compose = readFileSync(join(root, 'compose.yaml'), 'utf8');
  const example = readFileSync(join(root, '.env.example'), 'utf8').split(/\r?\n/);
  const names = POSTING_ADAPTERS.flatMap((adapter) => adapter.keyEnv ?? []);
  assert.ok(names.length > 0);
  for (const name of names) {
    assert.ok(compose.includes(`\n      ${name}: \${${name}:-}`), `${name} in compose.yaml`);
    const line = example.indexOf(`${name}=`);
    assert.ok(line > 0, `${name} in .env.example`);
    // The deploy script exports only the keys whose comment line has the tag.
    assert.match(
      example[line - 1],
      /@ssm=\/sirloinbh\/news-digest\/[a-z0-9-]+/,
      `${name} @ssm tag`,
    );
  }
});

test('each posting source has its own queue name and cron', () => {
  const queues = [saramin, work24].map((a) =>
    postingQueue({} as never, a, byKeyword({}), quiet, {}),
  );
  assert.deepEqual(
    queues.map((q) => q.name),
    ['jobs-saramin-jobs', 'jobs-work24-jobs'],
  );
  assert.ok(queues.every((q) => typeof q.schedule === 'string'));
});

// The store and the routes need PostgreSQL: CI and a local test stack set TEST_DATABASE_URL.
async function ownDatabase(t: TestContext) {
  const source = new URL(process.env.TEST_DATABASE_URL ?? '');
  const name = `jobs_test_${process.pid}_${randomBytes(4).toString('hex')}`;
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
    '005_job_postings.sql',
    '006_job_posting_tags.sql',
    '007_job_match.sql',
    '012_job_posting_saved.sql',
    '030_posting_found_by.sql',
  ]) {
    await pool.query(
      readFileSync(join(import.meta.dirname, '../../database/migrations', file), 'utf8'),
    );
  }
  await pool.query("INSERT INTO sources (id, name) VALUES ('s', 'Source S')");
  return pool;
}

test('new postings are added once, a missing one is closed, and a returning one opens again', async (t) => {
  if (!process.env.TEST_DATABASE_URL) return t.skip('TEST_DATABASE_URL is not set');
  const pool = await ownDatabase(t);
  await useDatabaseClock(t, pool);
  const a = posting({ externalId: 'a' });
  const b = posting({ externalId: 'b', url: 'https://jobs.example/b' });
  const run = (complete = true) => ({ startedAt: new Date(Date.now() - 5000), complete });
  assert.deepEqual(
    await savePostings(pool, 's', [a, b], { startedAt: new Date(0), complete: true }),
    {
      added: 2,
      closed: 0,
    },
  );
  assert.deepEqual(await savePostings(pool, 's', [a, b], run()), { added: 0, closed: 0 });
  // Only a is listed now: b is closed.
  await pool.query("UPDATE job_postings SET last_seen_at = now() - interval '1 day'");
  assert.deepEqual(await savePostings(pool, 's', [a], { startedAt: new Date(), complete: true }), {
    added: 0,
    closed: 1,
  });
  // An incomplete run closes nothing by absence.
  await pool.query(
    "UPDATE job_postings SET last_seen_at = now() - interval '1 day' WHERE external_id = 'a'",
  );
  assert.equal(
    (await savePostings(pool, 's', [], { startedAt: new Date(), complete: false })).closed,
    0,
  );
  // b comes back.
  await savePostings(pool, 's', [b], { startedAt: new Date(), complete: false });
  const rows = await pool.query(
    'SELECT external_id, closed_at IS NULL AS open FROM job_postings ORDER BY external_id',
  );
  assert.deepEqual(rows.rows, [
    { external_id: 'a', open: true },
    { external_id: 'b', open: true },
  ]);
});

test('the filters hide a posting without closing it, and only a search that found it can close it', async (t) => {
  if (!process.env.TEST_DATABASE_URL) return t.skip('TEST_DATABASE_URL is not set');
  const pool = await ownDatabase(t);
  await useDatabaseClock(t, pool);
  const now = Math.floor(Date.now() / 1000);
  const row = (id: string, region: string, min: number) => ({
    id,
    url: `https://jobs.example/${id}`,
    company: { detail: { name: 'Acme' } },
    position: {
      title: `Role ${id}`,
      location: { name: region },
      'experience-level': { code: 2, min, max: 0 },
    },
    'expiration-timestamp': now + 30 * 86_400,
  });
  const list = (...job: object[]) => ok({ jobs: { total: job.length, job } });
  const collect = async (routes: Record<string, HttpResponse>) => {
    await pool.query("UPDATE job_postings SET last_seen_at = now() - interval '1 day'");
    const queue = postingQueue(pool, saramin, byKeyword(routes), quiet, {
      SARAMIN_ACCESS_KEY: 'k',
    });
    await queue.handler({}, job);
  };
  const titles = async (state: 'open' | 'closed') =>
    (await listPostings(pool, state)).map((p) => p.title).sort();
  const filters = { keywords: ['node', 'java'], region: null, experienceYears: null };
  await saveFilters(pool, filters);
  const both = {
    node: list(row('1', '서울', 0), row('2', '부산', 5)),
    java: list(row('2', '부산', 5), row('3', '', 0)),
  };
  await collect(both);
  assert.deepEqual(await titles('open'), ['Role 1', 'Role 2', 'Role 3']);

  // A narrower region hides Role 2 at once, and a complete run does not close it. Role 3 states no region.
  await saveFilters(pool, { ...filters, region: '서울' });
  assert.deepEqual(await titles('open'), ['Role 1', 'Role 3']);
  await collect(both);
  assert.deepEqual(await titles('open'), ['Role 1', 'Role 3']);
  assert.deepEqual(await titles('closed'), []);
  await saveFilters(pool, { ...filters, experienceYears: 3 });
  assert.deepEqual(await titles('open'), ['Role 1', 'Role 3']);
  await saveFilters(pool, filters);
  assert.deepEqual(await titles('open'), ['Role 1', 'Role 2', 'Role 3']);

  // Without "java" nobody asked for Role 3, so its absence says nothing; "node" still finds Role 1 but not Role 2.
  await saveFilters(pool, { ...filters, keywords: ['node'] });
  await collect({ node: list(row('1', '서울', 0)) });
  assert.deepEqual(await titles('open'), ['Role 1']);
  assert.deepEqual(await titles('closed'), ['Role 2']);
  await saveFilters(pool, filters);
  assert.deepEqual(await titles('open'), ['Role 1', 'Role 3']);
});

test('a high match outside the filters is not announced, and a source without keywords is never hidden', async (t) => {
  if (!process.env.TEST_DATABASE_URL) return t.skip('TEST_DATABASE_URL is not set');
  const pool = await ownDatabase(t);
  await saveFilters(pool, { keywords: ['node'], region: '서울', experienceYears: null });
  await savePostings(
    pool,
    's',
    [
      posting({ externalId: 'in', title: 'Inside', location: '서울', foundBy: ['node'] }),
      posting({ externalId: 'out', title: 'Outside', location: '부산', foundBy: ['node'] }),
      posting({ externalId: 'hn', title: 'Remote', location: 'Remote' }),
    ],
    { startedAt: new Date(), complete: false },
  );
  await pool.query('UPDATE job_postings SET match_score = 90');
  const high = await listUnnotifiedHighMatches(pool, 70);
  assert.deepEqual(high.map((match) => match.title).sort(), ['Inside', 'Remote']);
});

test('a new hiring thread closes the posts of the last one, also when it is too long to read in one run', async (t) => {
  if (!process.env.TEST_DATABASE_URL) return t.skip('TEST_DATABASE_URL is not set');
  const pool = await ownDatabase(t);
  const base = 'https://hacker-news.firebaseio.com/v0';
  const day = 86_400;
  const start = Math.floor(Date.now() / 1000) - 33 * day;
  // 201 comments, one more than a run reads. Only the first is a match, posted a day after the thread.
  const thread = (id: number, time: number): Record<string, HttpResponse> => {
    const kids = Array.from({ length: 201 }, (_, i) => id * 1000 + i);
    const answers: Record<string, HttpResponse> = {
      [`${base}/item/${id}.json`]: ok({
        id,
        type: 'story',
        title: 'Ask HN: Who is hiring?',
        time,
        kids,
      }),
    };
    for (const kid of kids)
      answers[`${base}/item/${kid}.json`] = ok({
        id: kid,
        time: time + day,
        text: kid === kids[0] ? `Company ${id} | Engineer | REMOTE` : 'Onsite only',
      });
    return answers;
  };
  const run = async (submitted: number[], answers: Record<string, HttpResponse>) => {
    const routes: Record<string, HttpResponse> = {
      ...answers,
      [`${base}/user/whoishiring.json`]: ok({ submitted }),
    };
    const http: Http = { get: (url) => Promise.resolve(routes[url]) };
    await postingQueue(pool, hnHiring, http, quiet, {}).handler({}, job);
  };
  const titles = async (state: 'open' | 'closed') =>
    (await listPostings(pool, state)).map((p) => p.company);
  const last = thread(1, start);
  await run([1], last);
  await run([1], last);
  assert.deepEqual(await titles('open'), ['Company 1']);
  await run([2, 1], { ...last, ...thread(2, start + 31 * day) });
  assert.deepEqual(await titles('open'), ['Company 2']);
  assert.deepEqual(await titles('closed'), ['Company 1']);
});

test('a posting whose deadline has passed is closed even when the run was incomplete', async (t) => {
  if (!process.env.TEST_DATABASE_URL) return t.skip('TEST_DATABASE_URL is not set');
  const pool = await ownDatabase(t);
  const expired = posting({ externalId: 'old', deadline: '2020-01-01' });
  const result = await savePostings(pool, 's', [expired], {
    startedAt: new Date(),
    complete: false,
  });
  assert.deepEqual(result, { added: 1, closed: 1 });
});

test('the filter and posting routes validate input and list open and closed postings', async (t) => {
  if (!process.env.TEST_DATABASE_URL) return t.skip('TEST_DATABASE_URL is not set');
  const pool = await ownDatabase(t);
  await savePostings(
    pool,
    's',
    [posting({ externalId: 'a' }), posting({ externalId: 'z', deadline: '2020-01-01' })],
    {
      startedAt: new Date(),
      complete: false,
    },
  );
  const server = await listen(createApp(pool));
  t.after(() => void server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const send = async (path: string, init?: RequestInit) => {
    const res = await fetch(base + path, {
      headers: { 'content-type': 'application/json' },
      ...init,
    });
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };

  assert.deepEqual((await send('/api/job-filters')).body, {
    keywords: [],
    region: null,
    experienceYears: null,
  });
  const bad = await send('/api/job-filters', {
    method: 'PUT',
    body: JSON.stringify({
      keywords: ['a', 'b', 'c', 'd', 'e', 'f'],
      region: null,
      experienceYears: -1,
    }),
  });
  assert.equal(bad.status, 400);
  const saved = await send('/api/job-filters', {
    method: 'PUT',
    body: JSON.stringify({
      keywords: ['node', 'node', 'react'],
      region: '서울',
      experienceYears: 3,
    }),
  });
  assert.deepEqual(saved.body, { keywords: ['node', 'react'], region: '서울', experienceYears: 3 });
  assert.deepEqual(await readFilters(pool), saved.body);

  const open = (await send('/api/job-postings')).body.postings as {
    title: string;
    isNew: boolean;
    source: string;
  }[];
  assert.equal(open.length, 1);
  assert.equal(open[0].source, 'Source S');
  assert.equal(open[0].isNew, true);
  const closed = (await send('/api/job-postings?state=closed')).body.postings as unknown[];
  assert.equal(closed.length, 1);
  assert.equal((await send('/api/job-postings?state=nope')).status, 400);
});

test('match scores are stored, sort the list, and a high match is pushed once', async (t) => {
  if (!process.env.TEST_DATABASE_URL) return t.skip('TEST_DATABASE_URL is not set');
  const pool = await ownDatabase(t);
  const run = { startedAt: new Date(), complete: false };
  await savePostings(
    pool,
    's',
    [posting({ externalId: 'a' }), posting({ externalId: 'b' }), posting({ externalId: 'c' })],
    run,
  );
  const ids = (
    await pool.query<{ id: number; external_id: string }>(
      'SELECT id, external_id FROM job_postings',
    )
  ).rows;
  const idOf = (external: string) => ids.find((row) => row.external_id === external)!.id;
  await saveMatches(pool, [
    { id: idOf('a'), score: 40, skills: ['go'] },
    { id: idOf('b'), score: 90, skills: ['typescript', 'node'] },
  ]);
  const byMatch = await listPostings(pool, 'open', 'match');
  assert.deepEqual(
    byMatch.map((p) => p.matchScore),
    [90, 40, null],
  );
  assert.deepEqual(byMatch[0].matchSkills, ['typescript', 'node']);
  const high = await listUnnotifiedHighMatches(pool, 70);
  assert.deepEqual(
    high.map((h) => h.id),
    [idOf('b')],
  );
  await markNotified(pool, [idOf('b')]);
  assert.deepEqual(await listUnnotifiedHighMatches(pool, 70), []);
  // A rescore keeps the push state: it is not sent again.
  await saveMatches(pool, [{ id: idOf('b'), score: 95, skills: ['typescript'] }]);
  assert.deepEqual(await listUnnotifiedHighMatches(pool, 70), []);
});
