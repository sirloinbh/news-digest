import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';

import type express from 'express';
import type { Pool } from 'pg';

import { createApp } from '../src/app.js';
import { type ApplicationSaver, createApplicationSaver } from '../src/jobs-postings/save.js';
import { HttpError } from '../src/standard/http.js';

// Saving a posting to the application pipeline (#19). The shared-ai answer and the database are fixtures.

test('the saver calls the create_application tool with the bearer token and reads both answer shapes', async () => {
  const seen: { url: string; authorization: string | null; body: unknown }[] = [];
  const answer = { application: { id: 12 }, duplicate: false };
  let nested = false;
  const saver = createApplicationSaver({
    url: 'http://shared-ai-api:3111/',
    token: 'SECRET',
    fetchImpl: ((url: string, init?: RequestInit) => {
      seen.push({
        url,
        authorization: new Headers(init?.headers).get('authorization'),
        body: JSON.parse(String(init?.body)),
      });
      return Promise.resolve(
        new Response(JSON.stringify({ result: nested ? { result: answer } : answer }), {
          status: 200,
        }),
      );
    }) as typeof fetch,
  });
  const posting = {
    companyName: 'Example',
    position: 'Dev',
    postingUrl: 'https://example.com/1',
    deadline: '2026-12-31',
  };
  assert.deepEqual(await saver.save(posting, 'user-1'), { applicationId: 12, duplicate: false });
  nested = true;
  assert.deepEqual(await saver.save(posting), { applicationId: 12, duplicate: false });
  assert.equal(
    seen[0].url,
    'http://shared-ai-api:3111/api/service/tools/dev_career_portfolio__create_application',
  );
  assert.equal(seen[0].authorization, 'Bearer SECRET');
  assert.deepEqual(seen[0].body, { input: posting, actingUser: 'user-1' });
});

test('a refusal from shared-ai becomes an error without the token', async () => {
  const saver = createApplicationSaver({
    url: 'http://x',
    token: 'SECRET',
    fetchImpl: (() => Promise.resolve(new Response('no SECRET', { status: 403 }))) as typeof fetch,
  });
  await assert.rejects(
    saver.save({ companyName: 'A', position: 'B', postingUrl: 'https://x.test', deadline: null }),
    (error) => {
      assert.ok(error instanceof HttpError && error.status === 502);
      assert.equal(error.message.includes('SECRET'), false);
      return true;
    },
  );
});

test('no answer of shared-ai reaches the browser as a 4xx, so a wrong token never looks like a lost session', async () => {
  const answers: [() => Promise<Response>, number][] = [
    [() => Promise.resolve(new Response('no SECRET', { status: 401 })), 502],
    [() => Promise.resolve(new Response('no SECRET', { status: 403 })), 502],
    [() => Promise.resolve(new Response('', { status: 404 })), 502],
    [() => Promise.resolve(new Response('', { status: 500 })), 502],
    [() => Promise.resolve(new Response('', { status: 429 })), 503],
    [() => Promise.resolve(new Response('', { status: 503 })), 503],
    [() => Promise.resolve(new Response('{"result":{}}', { status: 200 })), 502],
    [() => Promise.resolve(new Response('<html>', { status: 200 })), 502],
    [() => Promise.reject(new TypeError('fetch failed SECRET')), 503],
  ];
  for (const [fetchImpl, status] of answers) {
    const saver = createApplicationSaver({ url: 'http://x', token: 'SECRET', fetchImpl });
    const result = await post(fakePool(row).pool, saver, '/api/job-postings/5/save');
    assert.equal(result.status, status);
    assert.match(String(result.body.error), /^shared-ai /);
    assert.ok(!String(result.body.error).includes('SECRET'));
  }
});

function fakePool(row: Record<string, unknown> | null) {
  const updates: unknown[][] = [];
  const pool = {
    query: (text: string, params: unknown[] = []) => {
      if (text.startsWith('SELECT id, url, title'))
        return Promise.resolve({ rows: row ? [row] : [] });
      if (text.startsWith('UPDATE job_postings')) {
        updates.push(params);
        return Promise.resolve({ rows: [], rowCount: 1 });
      }
      return Promise.resolve({ rows: [] });
    },
  };
  return { pool: pool as unknown as Pool, updates };
}

async function post(
  pool: Pool,
  saver: ApplicationSaver | undefined,
  path: string,
  auth?: express.RequestHandler,
) {
  const server = createApp(pool, { applicationSaver: saver, auth }).listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  try {
    const response = await fetch(
      `http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`,
      { method: 'POST' },
    );
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
}

const row = {
  id: 5,
  url: 'https://example.com/jobs/5',
  title: 'Backend developer',
  company: 'Example Corp',
  deadline: '2026-12-31',
  saved_application_id: null,
};

test('the save route sends the posting once and remembers the application', async () => {
  const sent: unknown[] = [];
  const saver: ApplicationSaver = {
    save: (a) => (sent.push(a), Promise.resolve({ applicationId: 9, duplicate: false })),
  };
  const { pool, updates } = fakePool(row);
  const result = await post(pool, saver, '/api/job-postings/5/save');
  assert.equal(result.status, 200);
  assert.deepEqual(result.body, { applicationId: 9, duplicate: false });
  assert.deepEqual(sent, [
    {
      companyName: 'Example Corp',
      position: 'Backend developer',
      postingUrl: 'https://example.com/jobs/5',
      deadline: '2026-12-31',
    },
  ]);
  assert.deepEqual(updates, [[5, 9]]);
});

test('the save route names the signed-in user to shared-ai', async () => {
  const acting: (string | undefined)[] = [];
  const saver: ApplicationSaver = {
    save: (_a, user) => (
      acting.push(user),
      Promise.resolve({ applicationId: 9, duplicate: false })
    ),
  };
  const signedIn: express.RequestHandler = (req, _res, next) => {
    Object.assign(req, { user: { id: 'user-1' } });
    next();
  };
  await post(fakePool(row).pool, saver, '/api/job-postings/5/save', signedIn);
  assert.deepEqual(acting, ['user-1']);
});

test('a posting saved before answers with its application and sends nothing', async () => {
  const saver: ApplicationSaver = { save: () => assert.fail('not called') };
  const { pool } = fakePool({ ...row, saved_application_id: 4 });
  assert.deepEqual((await post(pool, saver, '/api/job-postings/5/save')).body, {
    applicationId: 4,
    duplicate: true,
  });
});

test('the save route answers 404 for an unknown posting, 400 for a bad id and 503 without the token', async () => {
  const saver: ApplicationSaver = { save: () => assert.fail('not called') };
  assert.equal((await post(fakePool(null).pool, saver, '/api/job-postings/5/save')).status, 404);
  assert.equal((await post(fakePool(row).pool, saver, '/api/job-postings/abc/save')).status, 400);
  assert.equal((await post(fakePool(row).pool, undefined, '/api/job-postings/5/save')).status, 503);
});
