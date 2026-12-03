import * as webpush from 'web-push';

import type { NotifyHighMatches } from './jobs-postings/match-queue.js';
import type { HighMatch } from './jobs-postings/store.js';
import type { CriticalAlert, NotifyCritical } from './security-alerts/critical.js';
import { logJob } from './standard/jobs.js';
import {
  createSender,
  type PushDb,
  type PushMessage,
  type SendPush,
  sendToAll,
  type VapidConfig,
  vapidFromEnv,
} from './standard/web-push.js';

// Web Push for news-digest (#42): the shared module (standard/web-push.ts) holds the keys, the subscriptions and the
// send; this file decides what is worth a message and tells the jobs which items were delivered. An item counts as
// delivered only when at least one device received its message, so with no subscribed device (or a failed send) it
// stays un-notified and the next run tries again.

const MAX_TITLES = 3;

type Log = (line: string) => void;

/** The push failure lines go to the same structured log as the jobs. */
export const pushLog: Log = (message) => logJob({ level: 'error', event: 'push_failed', message });

/** `undefined` while the VAPID keys are not set (a user step): then nothing is pushed or marked. */
export function createPush(
  env: Record<string, string | undefined> = process.env,
): { vapid: VapidConfig; send: SendPush } | undefined {
  const vapid = vapidFromEnv(env);
  if (!vapid) return undefined;
  return { vapid, send: createSender(vapid, webpush) };
}

const titleList = (titles: string[]) =>
  titles.slice(0, MAX_TITLES).join(' · ') + (titles.length > MAX_TITLES ? ' …' : '');

/** One message for a batch: the item itself when there is one, otherwise a count and the first titles. */
export function highMatchMessage(matches: HighMatch[]): PushMessage {
  const [first] = matches;
  if (matches.length === 1 && first)
    return {
      title: `Job match ${first.score}%: ${first.title}`,
      body: first.company,
      url: '/jobs',
      tag: 'jobs-match',
    };
  return {
    title: `${matches.length} new high job matches`,
    body: titleList(matches.map((m) => m.title)),
    url: '/jobs',
    tag: 'jobs-match',
  };
}

export function criticalMessage(alerts: CriticalAlert[]): PushMessage {
  const [first] = alerts;
  const exploited = alerts.some((a) => a.exploited);
  if (alerts.length === 1 && first)
    return {
      title: `${exploited ? 'Exploited' : 'Critical'}: ${first.title}`,
      body: first.repo,
      url: '/security',
      tag: 'security-critical',
    };
  return {
    title: `${alerts.length} new critical findings${exploited ? ' (some exploited)' : ''}`,
    body: titleList(alerts.map((a) => a.title)),
    url: '/security',
    tag: 'security-critical',
  };
}

/** Sends one message for the batch; returns the batch when a device got it, else nothing was delivered. */
async function deliver<T>(
  db: PushDb,
  send: SendPush,
  items: T[],
  message: PushMessage,
  log?: Log,
): Promise<T[]> {
  if (items.length === 0) return [];
  const result = await sendToAll(db, send, message, { log });
  return result.sent > 0 ? items : [];
}

export function highMatchNotifier(db: PushDb, send: SendPush, log?: Log): NotifyHighMatches {
  return async (matches) =>
    (await deliver(db, send, matches, highMatchMessage(matches), log)).map((m) => m.id);
}

export function criticalNotifier(db: PushDb, send: SendPush, log?: Log): NotifyCritical {
  return (alerts) => deliver(db, send, alerts, criticalMessage(alerts), log);
}
