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
import { tools } from '../src/ai-tools.js';
import { createApp } from '../src/app.js';
import {
  makeSecurityBrief,
  readSecurityBrief,
  securityBriefQueue,
} from '../src/security-alerts/brief.js';
import { listen } from './listen.js';

// The private security brief (#200). Made-up repos and findings; shared-ai is a fake.

const quiet = () => undefined;

function fakeAi(
  answer: string | Error = '## 먼저 할 일\n1. left-pad [here](https://evil.example)',
) {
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

async function ownDatabase(t: TestContext) {
  const source = new URL(process.env.TEST_DATABASE_URL ?? '');
  const name = `secbrief_test_${process.pid}_${randomBytes(4).toString('hex')}`;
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
    '009_dependency_findings.sql',
    '010_repo_alerts.sql',
    '023_known_exploited_cves.sql',
    '024_osv_fixes.sql',
    '034_security_briefs.sql',
  ])
    await pool.query(
      readFileSync(join(import.meta.dirname, '../../database/migrations', file), 'utf8'),
    );
  return pool;
}

async function seed(pool: Pool) {
  await pool.query(
    `INSERT INTO osv_vulns (osv_id, summary, severity, cve_id, fixes) VALUES
       ('GHSA-1', 'Bad padding', 'high', 'CVE-2026-1', '[{"name":"left-pad","fixed":"1.3.1"}]'),
       ('GHSA-2', 'Old bug', 'medium', 'CVE-2026-2', '[]')`,
  );
  await pool.query("INSERT INTO known_exploited_cves VALUES ('CVE-2026-2')");
  await pool.query(
    `INSERT INTO dependency_findings (repo, package, version, dev, osv_id, resolved_at) VALUES
       ('o/a', 'left-pad', '1.3.0', false, 'GHSA-1', NULL), ('o/b', 'left-pad', '1.3.0', true, 'GHSA-1', NULL),
       ('o/a', 'old-lib', '2.0.0', true, 'GHSA-2', NULL), ('o/a', 'solved-lib', '1.0.0', false, 'GHSA-1', now())`,
  );
  await pool.query(
    `INSERT INTO repo_alerts (repo, kind, number, severity, title, location, url, created_at)
     VALUES ('o/a', 'secret-scanning', 1, 'critical', 'AWS Access Key', 'secret/place.ts', 'https://github.example/a/1', now())`,
  );
}

test('a day without an open finding makes no call, and the same findings make no second brief', async (t) => {
  if (!process.env.TEST_DATABASE_URL) return t.skip('TEST_DATABASE_URL is not set');
  const pool = await ownDatabase(t);
  const { ai, asked } = fakeAi();
  assert.deepEqual(await makeSecurityBrief(pool, ai, quiet), { made: false, reason: 'no-finding' });
  assert.equal(asked.length, 0);

  await seed(pool);
  assert.deepEqual(await makeSecurityBrief(pool, ai, quiet), { made: true });
  assert.equal(asked[0].job, 'news-digest-security-brief');
  const { prompt } = asked[0];
  // Known exploited first; the same package in two repos is one line, used at run time in one of them.
  assert.ok(prompt.indexOf('old-lib 2.0.0') < prompt.indexOf('left-pad 1.3.0'));
  assert.match(
    prompt,
    /old-lib 2\.0\.0 \| medium, known exploited \| CVE-2026-2 \| fixed in: none listed/,
  );
  assert.match(
    prompt,
    /left-pad 1\.3\.0 \| high \| CVE-2026-1 \| fixed in: 1\.3\.1 \| repos: a, b \| used at run time/,
  );
  assert.match(prompt, /alert \| secret-scanning \| critical \| repo: a \| AWS Access Key/);
  // Neither the place of a secret, nor a link, nor a solved finding is sent.
  assert.doesNotMatch(prompt, /place\.ts|github\.example|solved-lib/);

  // The next day: nothing changed, so nobody is asked and the page keeps the brief.
  await pool.query('UPDATE security_briefs SET day = day - 1');
  assert.deepEqual(await makeSecurityBrief(pool, ai, quiet), { made: false, reason: 'unchanged' });
  assert.equal(asked.length, 1);
  assert.equal((await readSecurityBrief(pool))?.text, '## 먼저 할 일\n1. left-pad here');
  // One solved finding is a change.
  await pool.query("UPDATE dependency_findings SET resolved_at = now() WHERE package = 'old-lib'");
  assert.deepEqual(await makeSecurityBrief(pool, ai, quiet), { made: true });
  // With everything solved the last brief is not shown any more.
  await pool.query('UPDATE dependency_findings SET resolved_at = now()');
  await pool.query('UPDATE repo_alerts SET resolved_at = now()');
  assert.equal(await readSecurityBrief(pool), null);
});

test('the switch, the cap, an outage and an unusable answer store nothing', async (t) => {
  if (!process.env.TEST_DATABASE_URL) return t.skip('TEST_DATABASE_URL is not set');
  const pool = await ownDatabase(t);
  await seed(pool);
  const run = (answer: string | Error) => makeSecurityBrief(pool, fakeAi(answer).ai, quiet);
  assert.deepEqual(await run(new JobOff('x')), { made: false, reason: 'off' });
  assert.deepEqual(await run(new LimitReached()), { made: false, reason: 'limit' });
  await assert.rejects(run(new ServiceUnavailable('down')), ServiceUnavailable);
  await assert.rejects(run(' '), SummaryFailed);
  assert.equal((await pool.query('SELECT 1 FROM security_briefs')).rowCount, 0);
});

test('the brief is on its route only: not in the log, the job result or an AI tool', async (t) => {
  if (!process.env.TEST_DATABASE_URL) return t.skip('TEST_DATABASE_URL is not set');
  const pool = await ownDatabase(t);
  await seed(pool);
  const lines: unknown[] = [];
  const queue = securityBriefQueue(pool, fakeAi('Upgrade left-pad').ai, (line) => lines.push(line));
  const result = await queue.handler(
    {},
    { id: 'j', queue: 'security-brief', attempt: 1, requestId: null },
  );
  assert.deepEqual(result, { made: true });
  assert.doesNotMatch(JSON.stringify([lines, result]), /left-pad|Upgrade/);
  assert.ok(!tools.some((tool) => /brief/.test(tool.name)));
  const server = await listen(createApp(pool));
  t.after(() => void server.close());
  const { port } = server.address() as AddressInfo;
  const response = await fetch(`http://127.0.0.1:${port}/api/security/brief`);
  assert.match(JSON.stringify(await response.json()), /Upgrade left-pad/);
});
