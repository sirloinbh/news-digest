import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';

import { Pool } from 'pg';

import { createApp } from '../src/app.js';
import { dartDisclosures } from '../src/collect/sources/dart.js';
import { ECONOMY_SOURCES } from '../src/collect/sources/economy-news.js';
import type { Http } from '../src/collect/types.js';
import { fetchIndicators, range } from '../src/economy/ecos.js';
import { indicatorQueue } from '../src/economy/queue.js';
import { listen } from './listen.js';

// DART disclosures and ECOS indicators (#29). Every answer is a made-up fixture: CI makes no network calls.

const none = { etag: null, lastModified: null };
const quiet = () => undefined;
const job = { id: '1', queue: 'q', attempt: 1, requestId: null };
const serve = (body: string, seen: string[] = []): Http => ({
  get(url) {
    seen.push(url);
    return Promise.resolve({ status: 200, body, etag: null, lastModified: null });
  },
});

test('DART: listed companies only, title and link to the disclosure, the key only in the request', async () => {
  const seen: string[] = [];
  const body = JSON.stringify({
    status: '000',
    list: [
      {
        corp_name: '가나다전자',
        report_nm: '유상증자결정',
        rcept_no: '20261203000123',
        rcept_dt: '20261203',
        stock_code: '005930',
      },
      {
        corp_name: '비상장회사',
        report_nm: '주요사항보고서',
        rcept_no: '20261203000124',
        rcept_dt: '20261203',
        stock_code: ' ',
      },
    ],
  });
  const adapter = dartDisclosures('SECRETKEY', () => new Date('2026-12-04T01:00:00Z'));
  const result = await adapter.fetch(serve(body, seen), none);
  assert.equal(result.notModified, false);
  if (result.notModified) return;
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].title, '가나다전자 유상증자결정');
  assert.equal(result.items[0].url, 'https://dart.fss.or.kr/dsaf001/main.do?rcpNo=20261203000123');
  assert.equal(result.items[0].publishedAt?.toISOString(), '2026-12-02T15:00:00.000Z');
  assert.deepEqual(result.items[0].tags, ['economy', 'disclosure']);
  assert.match(seen[0], /bgn_de=20261201&end_de=20261204&pblntf_ty=B/);
  assert.ok(!JSON.stringify(result.items).includes('SECRETKEY'));
  assert.ok(ECONOMY_SOURCES.includes(adapter.id));
});

test('DART: no data is an empty day, other statuses are errors without the key', async () => {
  const adapter = dartDisclosures('SECRETKEY');
  const empty = await adapter.fetch(serve('{"status":"013","message":"no data"}'), none);
  assert.deepEqual(empty.notModified === false && empty.items, []);
  await assert.rejects(
    adapter.fetch(serve('{"status":"010","message":"unregistered key SECRETKEY"}'), none),
    (error: Error) => error.message === 'DART answered 010',
  );
});

test('ECOS: ranges, one request per indicator with the key in the path, and the points', async () => {
  assert.deepEqual(range('D', new Date('2026-12-04T01:00:00Z')), {
    start: '20261020',
    end: '20261204',
  });
  assert.deepEqual(range('M', new Date('2026-12-04T01:00:00Z')), {
    start: '202510',
    end: '202612',
  });
  const seen: string[] = [];
  const body = JSON.stringify({
    StatisticSearch: {
      list_total_count: 2,
      row: [
        { TIME: '20261202', DATA_VALUE: '2.75' },
        { TIME: '20261203', DATA_VALUE: '2.5' },
        { TIME: '20261204', DATA_VALUE: 'n/a' },
      ],
    },
  });
  const points = await fetchIndicators(serve(body, seen), 'KEY', new Date('2026-12-04T01:00:00Z'));
  assert.equal(seen.length, 3);
  assert.ok(
    seen[0].startsWith('https://ecos.bok.or.kr/api/StatisticSearch/KEY/json/kr/1/60/722Y001/D/'),
  );
  assert.equal(points.filter((p) => p.code === 'base-rate').length, 2);
  assert.deepEqual(points[1], { code: 'base-rate', period: '20261203', value: 2.5 });
});

test('ECOS: no data in the range is skipped, other result codes are errors without the key', async () => {
  const empty = await fetchIndicators(
    serve('{"RESULT":{"CODE":"INFO-200","MESSAGE":"no data"}}'),
    'KEY',
  );
  assert.deepEqual(empty, []);
  await assert.rejects(
    fetchIndicators(serve('{"RESULT":{"CODE":"ERROR-100","MESSAGE":"bad key KEY"}}'), 'KEY'),
    (error: Error) => !error.message.includes('KEY') && error.message.includes('ERROR-100'),
  );
});

test('the indicator job skips without a key and does not call ECOS', async () => {
  let calls = 0;
  const http: Http = {
    get() {
      calls++;
      return Promise.reject(new Error('must not be called'));
    },
  };
  const queue = indicatorQueue({} as never, undefined, http, quiet);
  assert.deepEqual(await queue.handler({}, job), { skipped: true });
  assert.equal(calls, 0);
  assert.equal(queue.schedule, '20 9 * * 1-5');
});

// The store needs PostgreSQL: CI and a local test stack set TEST_DATABASE_URL. Each test makes a database of its own.
async function ownDatabase(t: TestContext) {
  const source = new URL(process.env.TEST_DATABASE_URL ?? '');
  const name = `indicators_test_${process.pid}_${randomBytes(4).toString('hex')}`;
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
  await pool.query(
    readFileSync(
      join(import.meta.dirname, '../../database/migrations/018_economy_indicators.sql'),
      'utf8',
    ),
  );
  return pool;
}

test('a run stores the points, a second run changes nothing, and the route gives latest value and change', async (t) => {
  if (!process.env.TEST_DATABASE_URL) return t.skip('TEST_DATABASE_URL is not set');
  const pool = await ownDatabase(t);
  const body = JSON.stringify({
    StatisticSearch: {
      row: [
        { TIME: '20261202', DATA_VALUE: '2.75' },
        { TIME: '20261203', DATA_VALUE: '2.5' },
      ],
    },
  });
  const queue = indicatorQueue(pool, 'KEY', serve(body), quiet);
  await queue.handler({}, job);
  await queue.handler({}, job);
  const rows = await pool.query('SELECT count(*)::int AS n FROM economy_indicators');
  assert.equal(rows.rows[0].n, 6); // 2 points for each of the 3 indicators: the same fixture answers all three
  const server = await listen(createApp(pool));
  t.after(() => void server.close());
  const res = await fetch(
    `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/economy/indicators`,
  );
  const answer = (await res.json()) as {
    indicators: { code: string; value: number; previous: number; change: number; period: string }[];
  };
  assert.deepEqual(
    answer.indicators.map((i) => i.code),
    ['base-rate', 'krw-usd', 'cpi'],
  );
  assert.equal(answer.indicators[0].value, 2.5);
  assert.equal(answer.indicators[0].previous, 2.75);
  assert.equal(answer.indicators[0].change, -0.25);
  assert.equal(answer.indicators[0].period, '20261203');
});

test('before the first run every indicator is null', async (t) => {
  if (!process.env.TEST_DATABASE_URL) return t.skip('TEST_DATABASE_URL is not set');
  const pool = await ownDatabase(t);
  const server = await listen(createApp(pool));
  t.after(() => void server.close());
  const res = await fetch(
    `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/economy/indicators`,
  );
  const answer = (await res.json()) as { indicators: { value: number | null }[] };
  assert.equal(answer.indicators.length, 3);
  assert.ok(answer.indicators.every((i) => i.value === null));
});
