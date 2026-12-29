import assert from 'node:assert/strict';
import test from 'node:test';

import * as webpush from 'web-push';

import { matchQueue } from '../src/jobs-postings/match-queue.js';
import {
  briefingMessage,
  briefingNotifier,
  createPush,
  criticalMessage,
  criticalNotifier,
  highMatchMessage,
  highMatchNotifier,
} from '../src/push.js';
import type { CriticalAlert } from '../src/security-alerts/critical.js';
import type { PushTarget } from '../src/standard/web-push.js';

// Web Push for high job matches and critical findings (#42). The push service is a fake; no network is used.

const job = { id: '1', queue: 'q', attempt: 1, requestId: null };
const quiet = () => undefined;
const match = (id: number, title = `Role ${id}`, score = 90) => ({
  id,
  title,
  company: 'Acme',
  url: `https://jobs.example/${id}`,
  score,
});
const alert = (over: Partial<CriticalAlert> = {}): CriticalAlert => ({
  kind: 'dependency',
  id: 1,
  repo: 'sirloinbh/workout-memo',
  title: 'left-pad 1.3.0: CVE-2026-1111',
  exploited: false,
  url: 'https://osv.dev/x',
  draft: { title: 't', body: 'b' },
  ...over,
});

/** A subscription table in memory: SELECT lists it, DELETE removes one. */
function fakePushDb(endpoints: string[]) {
  const rows = endpoints.map((endpoint) => ({ endpoint, p256dh: 'p', auth: 'a' }));
  const query = (text: string, values?: unknown[]) => {
    if (text.startsWith('DELETE')) {
      const at = rows.findIndex((r) => r.endpoint === values?.[1]);
      if (at >= 0) rows.splice(at, 1);
      return Promise.resolve({ rows: [] });
    }
    return Promise.resolve({ rows: text.startsWith('SELECT endpoint') ? [...rows] : [] });
  };
  return { rows, connect: () => Promise.resolve({ query, release: () => undefined }) };
}

const recorder = (fail?: (target: PushTarget) => unknown) => {
  const sent: { endpoint: string; payload: { title: string; body: string; url: string } }[] = [];
  return {
    sent,
    send: (target: PushTarget, payload: string) => {
      const error = fail?.(target);
      if (error) return Promise.reject(error as Error);
      sent.push({ endpoint: target.endpoint, payload: JSON.parse(payload) });
      return Promise.resolve();
    },
  };
};

test('one high match is announced by itself and several by count', () => {
  assert.deepEqual(highMatchMessage([match(1, 'Backend dev', 95)]), {
    title: 'Job match 95%: Backend dev',
    body: 'Acme',
    url: '/jobs',
    tag: 'jobs-match',
  });
  const many = highMatchMessage([match(1, 'A'), match(2, 'B'), match(3, 'C'), match(4, 'D')]);
  assert.equal(many.title, '4 new high job matches');
  assert.equal(many.body, 'A · B · C …');
});

test('a critical finding says critical, or exploited when it is on the CISA list', () => {
  assert.equal(criticalMessage([alert()]).title, 'Critical: left-pad 1.3.0: CVE-2026-1111');
  assert.equal(criticalMessage([alert({ exploited: true })]).title.startsWith('Exploited:'), true);
  const many = criticalMessage([alert(), alert({ id: 2, exploited: true })]);
  assert.equal(many.title, '2 new critical findings (some exploited)');
  assert.equal(many.url, '/security');
});

test('a delivered match is reported as delivered and goes to every device', async () => {
  const db = fakePushDb(['https://push.example/a', 'https://push.example/b']);
  const push = recorder();
  const delivered = await highMatchNotifier(db, 'owner-1', push.send)([match(1), match(2)]);
  assert.deepEqual(delivered, [1, 2]);
  assert.equal(push.sent.length, 2);
  assert.equal(push.sent[0]?.payload.url, '/jobs');
});

test('with no subscribed device nothing counts as delivered, so it is tried again later', async () => {
  const push = recorder();
  assert.deepEqual(await highMatchNotifier(fakePushDb([]), 'owner-1', push.send)([match(1)]), []);
  assert.deepEqual(await criticalNotifier(fakePushDb([]), 'owner-1', push.send)([alert()]), []);
  assert.equal(push.sent.length, 0);
});

test('a failed delivery stays undelivered, is logged without the endpoint, and a gone device is removed', async () => {
  const db = fakePushDb(['https://push.example/down']);
  const lines: string[] = [];
  const failing = recorder(() => new Error('push service unavailable'));
  assert.deepEqual(
    await highMatchNotifier(db, 'owner-1', failing.send, (l) => lines.push(l))([match(1)]),
    [],
  );
  assert.equal(lines.length, 1);
  assert.doesNotMatch(lines[0] ?? '', /push\.example/);
  assert.equal(db.rows.length, 1);

  const gone = recorder(() => Object.assign(new Error('gone'), { statusCode: 410 }));
  assert.deepEqual(await criticalNotifier(db, 'owner-1', gone.send)([alert()]), []);
  assert.equal(db.rows.length, 0);
});

test('an empty batch sends nothing', async () => {
  const push = recorder();
  assert.deepEqual(
    await highMatchNotifier(fakePushDb(['https://push.example/a']), 'owner-1', push.send)([]),
    [],
  );
  assert.equal(push.sent.length, 0);
});

test('push is off until all three VAPID values are set', () => {
  assert.equal(createPush({}), undefined);
  assert.equal(createPush({ VAPID_PUBLIC_KEY: 'a', VAPID_PRIVATE_KEY: 'b' }), undefined);
});

test('a fixture high match sends a push and is marked notified; a failed one is not', async () => {
  const marked: unknown[][] = [];
  const jobDb = (high: unknown[]) => ({
    query: (text: string, params?: unknown[]) => {
      if (text.includes('FROM job_postings WHERE closed_at IS NULL ORDER BY id'))
        return Promise.resolve({ rows: [] });
      if (text.includes('notified_at = now()')) marked.push(params ?? []);
      if (text.includes('notified_at IS NULL')) return Promise.resolve({ rows: high });
      return Promise.resolve({ rows: [], rowCount: 0 });
    },
  });
  const career = { profile: () => Promise.resolve({ skills: [], years: 0 }) };

  const ok = recorder();
  const subscribed = fakePushDb(['https://push.example/a']);
  const run = matchQueue(
    jobDb([match(7)]) as never,
    career,
    quiet,
    highMatchNotifier(subscribed, 'owner-1', ok.send),
  );
  assert.deepEqual(await run.handler({}, job), { scored: 0, high: 1, pushed: 1 });
  assert.deepEqual(marked, [[[7]]]);

  marked.length = 0;
  const bad = recorder(() => new Error('down'));
  const retry = matchQueue(
    jobDb([match(7)]) as never,
    career,
    quiet,
    highMatchNotifier(subscribed, 'owner-1', bad.send),
  );
  assert.deepEqual(await retry.handler({}, job), { scored: 0, high: 1, pushed: 0 });
  assert.deepEqual(marked, []);
});

const story = (title: string) => ({
  id: 1,
  title,
  url: 'https://x.example',
  summary: null,
  sources: ['s'],
});
const briefing = (over: Partial<Record<'dev' | 'security' | 'economy', string>> = {}) => ({
  day: '2026-12-05',
  notified: false,
  topics: {
    dev: over.dev ? [story(over.dev)] : [],
    security: over.security ? [story(over.security)] : [],
    economy: over.economy ? [story(over.economy)] : [],
  },
});

test('the briefing push names the top story of each topic and opens the briefing page', () => {
  const message = briefingMessage(briefing({ dev: 'Vite 9', economy: 'Rates held' }));
  assert.equal(message?.title, 'Morning briefing');
  assert.equal(message?.body, 'Dev: Vite 9\nEconomy: Rates held');
  assert.equal(message?.url, '/briefing');
  assert.equal(briefingMessage(briefing()), null);
});

test('a briefing push tells delivered, no device, no story and failed apart, and an empty briefing is not sent', async () => {
  const push = recorder();
  const one = fakePushDb(['https://push.example/a']);
  assert.equal(
    await briefingNotifier(one, 'owner-1', push.send)(briefing({ dev: 'Vite 9' })),
    'delivered',
  );
  assert.equal(push.sent[0]?.payload.url, '/briefing');
  assert.equal(
    await briefingNotifier(fakePushDb([]), 'owner-1', push.send)(briefing({ dev: 'A' })),
    'no-device',
  );
  const down = recorder(() => new Error('down'));
  assert.equal(await briefingNotifier(one, 'owner-1', down.send)(briefing({ dev: 'A' })), 'failed');
  const gone = recorder(() => Object.assign(new Error('gone'), { statusCode: 410 }));
  const old = fakePushDb(['https://push.example/old']);
  assert.equal(
    await briefingNotifier(old, 'owner-1', gone.send)(briefing({ dev: 'A' })),
    'no-device',
  );
  const before = push.sent.length;
  assert.equal(await briefingNotifier(one, 'owner-1', push.send)(briefing()), 'no-story');
  assert.equal(push.sent.length, before);
});

test('a malformed VAPID value turns push off with one error line that does not repeat it', () => {
  const keys = webpush.generateVAPIDKeys();
  const good = {
    VAPID_PUBLIC_KEY: keys.publicKey,
    VAPID_PRIVATE_KEY: keys.privateKey,
    VAPID_SUBJECT: 'mailto:me@example.com',
  };
  assert.ok(createPush(good, () => assert.fail('nothing to log')));
  for (const [name, value] of [
    ['VAPID_SUBJECT', 'me@example.com'],
    ['VAPID_PUBLIC_KEY', 'not-a-public-key'],
    ['VAPID_PRIVATE_KEY', 'not-a-private-key'],
  ]) {
    const lines: string[] = [];
    const push = createPush({ ...good, [name]: value }, (entry) => {
      lines.push(JSON.stringify(entry));
    });
    assert.equal(push, undefined);
    assert.equal(lines.length, 1);
    assert.match(lines[0], /"level":"error".*push_config_invalid/);
    for (const secret of [value, keys.publicKey, keys.privateKey])
      assert.ok(!lines[0].includes(secret));
  }
});
