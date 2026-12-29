import assert from 'node:assert/strict';
import test from 'node:test';

import type { Http, HttpResponse } from '../src/collect/types.js';
import { commentLines, hnHiring, toPosting } from '../src/jobs-postings/hn-hiring.js';
import { postingQueue } from '../src/jobs-postings/queue.js';

// The monthly "Who is hiring" thread (#17). Every answer is a made-up fixture: CI makes no network calls.

const BASE = 'https://hacker-news.firebaseio.com/v0';
const ok = (body: unknown): HttpResponse => ({
  status: 200,
  body: JSON.stringify(body),
  etag: null,
  lastModified: null,
});
const fakeHttp = (routes: Record<string, unknown>, seen: string[] = []): Http => ({
  get: (url) => {
    seen.push(url);
    const path = url.replace(BASE, '');
    return path in routes
      ? Promise.resolve(ok(routes[path]))
      : Promise.reject(new Error(`unexpected request ${path}`));
  },
});

test('commentLines turns HN HTML into plain lines and decodes entities', () => {
  assert.deepEqual(
    commentLines(
      'Acme | Backend &amp; Infra | REMOTE<p>We use <a href="https://x.example">Node</a> &#x2F; Postgres<br>Apply: a@b.example',
    ),
    ['Acme | Backend & Infra | REMOTE', 'We use Node / Postgres', 'Apply: a@b.example'],
  );
});

test('a remote or Korea comment becomes a posting with its first line, the link and stack tags', () => {
  const posting = toPosting({
    id: 11,
    time: 1764662400,
    text: 'Acme | Senior Backend Engineer | REMOTE (Korea ok)<p>Node.js, TypeScript, Postgres on AWS. The long body is never kept.',
  });
  assert.ok(posting);
  assert.equal(posting.title, 'Acme | Senior Backend Engineer | REMOTE (Korea ok)');
  assert.equal(posting.company, 'Acme');
  assert.equal(posting.location, 'Remote, Korea');
  assert.equal(posting.url, 'https://news.ycombinator.com/item?id=11');
  assert.deepEqual(posting.tags, ['typescript', 'node', 'aws', 'postgres']);
  assert.equal(JSON.stringify(posting).includes('long body'), false);
});

test('onsite posts, dead or deleted comments and empty text are skipped', () => {
  assert.equal(
    toPosting({ id: 1, text: 'Beta | Engineer | NYC onsite<p>Come to the office' }),
    null,
  );
  assert.equal(toPosting({ id: 2, text: 'Gamma | remote', dead: true }), null);
  assert.equal(toPosting({ id: 3, text: 'Gamma | remote', deleted: true }), null);
  assert.equal(toPosting({ id: 4 }), null);
});

const THREAD = {
  id: 100,
  type: 'story',
  title: 'Ask HN: Who is hiring? (December 2026)',
  time: 1764600000,
  kids: [11, 12, 13],
};
const routes = {
  '/user/whoishiring.json': { submitted: [101, 100, 99] },
  '/item/101.json': {
    id: 101,
    type: 'story',
    title: 'Ask HN: Who wants to be hired? (December 2026)',
  },
  '/item/100.json': THREAD,
  '/item/11.json': { id: 11, text: 'Acme | Engineer | REMOTE<p>Python', time: 1764662400 },
  '/item/12.json': { id: 12, text: 'Beta | Engineer | Berlin onsite' },
  '/item/13.json': { id: 13, text: 'Delta | Dev | Seoul, Korea<p>Kotlin' },
};

test("the adapter finds this month's hiring thread and keeps the matching comments", async () => {
  const result = await hnHiring.fetch(fakeHttp(routes), '', []);
  assert.equal(result.complete, true);
  assert.deepEqual(
    result.postings.map((p) => [p.externalId, p.tags]),
    [
      ['11', ['python']],
      ['13', ['kotlin']],
    ],
  );
});

test('with no hiring thread among the recent posts nothing is returned and only very old posts are closed', async () => {
  const result = await hnHiring.fetch(
    fakeHttp({
      '/user/whoishiring.json': { submitted: [101] },
      '/item/101.json': routes['/item/101.json'],
    }),
    '',
    [],
  );
  assert.deepEqual(result.postings, []);
  assert.equal(result.complete, false);
  const days = (Date.now() - result.openSince!.getTime()) / 86_400_000;
  assert.ok(days > 44 && days < 46, `${days} days`);
});

test('a thread with more comments than one run reads is not complete', async () => {
  const kids = Array.from({ length: 201 }, (_, i) => 1000 + i);
  const big: Record<string, unknown> = {
    '/user/whoishiring.json': { submitted: [100] },
    '/item/100.json': { ...THREAD, kids },
  };
  for (const id of kids) big[`/item/${id}.json`] = { id, text: 'x | y | nothing here' };
  const result = await hnHiring.fetch(fakeHttp(big), '', []);
  assert.equal(result.complete, false);
  assert.equal(result.postings.length, 0);
  // The posts of earlier threads can be closed all the same.
  assert.equal(result.openSince?.getTime(), 1764600000_000);
});

test('the queue runs a source without a key or keywords, and does not apply the owner filters to it', async () => {
  const stored: unknown[][] = [];
  const db = {
    query: (text: string, params?: unknown[]) => {
      if (text.includes('FROM job_filters'))
        return Promise.resolve({ rows: [{ keywords: [], region: 'Busan', experience_years: 30 }] });
      if (text.includes('INSERT INTO job_postings')) {
        stored.push(params ?? []);
        return Promise.resolve({ rows: [{ inserted: true }, { inserted: true }] });
      }
      return Promise.resolve({ rows: [], rowCount: 0 });
    },
  };
  const queue = postingQueue(db as never, hnHiring, fakeHttp(routes), () => undefined, {});
  assert.equal(queue.name, 'jobs-hn-hiring');
  const result = (await queue.handler(
    {},
    { id: '1', queue: 'q', attempt: 1, requestId: null },
  )) as {
    fetched: number;
    added: number;
  };
  assert.equal(result.fetched, 2);
  assert.equal(result.added, 2);
  assert.equal(JSON.parse(String(stored[0][1])).length, 2);
});
