import assert from 'node:assert/strict';
import { generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';

import { Pool } from 'pg';

import { createApp } from '../src/app.js';
import { LIST_TOOL } from '../src/standard/tools.js';
import { listen } from './listen.js';

// The AI tool call end to end (project-standards#1355): a call signed like shared-ai's goes through the real app, the
// real routes and the real database, and the answer holds the made-up fixture story. No shared-ai, no deploy and no
// network: the signing key pair is generated here, and the app is given only the public half, as on the server.

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const publicPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();

const b64 = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');

/** A call token as shared-ai signs it: EdDSA, bound to one tool and one `jti`, valid for 60 seconds. */
function callToken(tool: string, scope = 'news-digest:read') {
  const now = Math.floor(Date.now() / 1000);
  const head = b64({ alg: 'EdDSA', typ: 'JWT' });
  const claims = b64({
    iss: 'shared-ai',
    aud: 'news-digest',
    sub: 'owner-1',
    client: 'ai-shell',
    scope,
    iat: now,
    exp: now + 60,
    jti: randomBytes(8).toString('hex'),
    tool,
  });
  const signature = sign(null, Buffer.from(`${head}.${claims}`), privateKey).toString('base64url');
  return `${head}.${claims}.${signature}`;
}

async function ownDatabase(t: TestContext) {
  const source = new URL(process.env.TEST_DATABASE_URL ?? '');
  const name = `tools_test_${process.pid}_${randomBytes(4).toString('hex')}`;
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
  // Every migration, in order: the tools read stories, postings and alerts, and write an audit row.
  const dir = join(import.meta.dirname, '../../database/migrations');
  for (const file of readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort()) {
    await pool.query(readFileSync(join(dir, file), 'utf8'));
  }
  await pool.query("INSERT INTO sources (id, name) VALUES ('hacker-news', 'Hacker News')");
  const story = await pool.query<{ id: number }>(
    "INSERT INTO stories (title, url, hot_score) VALUES ('Rust 2.0 released', 'https://a.example/1', 9) RETURNING id",
  );
  await pool.query(
    "INSERT INTO articles (source_id, url, url_key, title, story_id) VALUES ('hacker-news', 'https://a.example/1', 'a.example/1', 'Rust 2.0 released', $1)",
    [story.rows[0].id],
  );
  return pool;
}

test('a call signed like shared-ai lists the tools and reads the stories, and the call is audited', async (t) => {
  if (!process.env.TEST_DATABASE_URL) return t.skip('TEST_DATABASE_URL is not set');
  const pool = await ownDatabase(t);
  const server = await listen(createApp(pool, { toolsPublicKey: publicPem }));
  t.after(() => void server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = async (path: string, token: string | null, body?: object) => {
    const res = await fetch(base + path, {
      method: body ? 'POST' : 'GET',
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };

  // The list: the four read tools, with the scope shared-ai checks.
  const list = await call('/internal/tools', callToken(LIST_TOOL));
  assert.equal(list.status, 200);
  const listed = list.body.tools as { name: string; scope: string }[];
  assert.deepEqual(listed.map((tool) => tool.name).sort(), [
    'list_job_postings',
    'list_security_alerts',
    'list_top_stories',
    'today_summary',
  ]);
  assert.ok(listed.every((tool) => tool.scope === 'news-digest:read'));

  // One tool call: the fixture story comes back.
  const stories = await call('/internal/tools/list_top_stories', callToken('list_top_stories'), {
    topic: 'dev',
  });
  assert.equal(stories.status, 200);
  const result = stories.body.result as { stories: { title: string }[] };
  assert.deepEqual(
    result.stories.map((story) => story.title),
    ['Rust 2.0 released'],
  );
  const today = await call('/internal/tools/today_summary', callToken('today_summary'), {});
  assert.equal(today.status, 200);
  // The shape that home and shared-ai check (#213).
  const { date, ...summary } = today.body.result as { date: string };
  assert.match(date, /^\d{4}-\d{2}-\d{2}$/);
  assert.deepEqual(summary, {
    headline: '1 new story',
    items: [{ label: 'Developer', value: '1' }],
    empty: false,
    path: '/briefing',
  });

  // The call left an audit row for the AI client, with no story text in it.
  const audit = await pool.query<{
    actor_type: string;
    client: string;
    tool: string;
    result: string;
  }>("SELECT actor_type, client, tool, result FROM audit_log WHERE tool = 'list_top_stories'");
  assert.deepEqual(audit.rows, [
    { actor_type: 'ai-tool', client: 'ai-shell', tool: 'list_top_stories', result: 'ok' },
  ]);

  // Refused: no token, a token for another tool, a token without the read scope, and a token used twice.
  assert.equal((await call('/internal/tools/list_top_stories', null, {})).status, 401);
  assert.equal(
    (await call('/internal/tools/list_top_stories', callToken('today_summary'), {})).status,
    401,
  );
  assert.equal(
    (
      await call(
        '/internal/tools/list_top_stories',
        callToken('list_top_stories', 'other:read'),
        {},
      )
    ).status,
    403,
  );
  const once = callToken('list_top_stories');
  assert.equal((await call('/internal/tools/list_top_stories', once, {})).status, 200);
  assert.equal((await call('/internal/tools/list_top_stories', once, {})).status, 401);
});

test('without the shared-ai public key the tool routes are not served', async (t) => {
  if (!process.env.TEST_DATABASE_URL) return t.skip('TEST_DATABASE_URL is not set');
  const pool = await ownDatabase(t);
  const server = await listen(createApp(pool));
  t.after(() => void server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const res = await fetch(`${base}/internal/tools`, {
    headers: { authorization: `Bearer ${callToken(LIST_TOOL)}` },
  });
  assert.equal(res.status, 404);
});
