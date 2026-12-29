import * as webpush from 'web-push';

import type { NotifyBriefing } from './briefing/queue.js';
import type { Briefing } from './briefing/store.js';
import { TOPICS } from './feed/topics.js';
import type { NotifyHighMatches } from './jobs-postings/match-queue.js';
import type { HighMatch } from './jobs-postings/store.js';
import type { CriticalAlert, NotifyCritical } from './security-alerts/critical.js';
import { logJob } from './standard/jobs.js';
import {
  createSender,
  type PushDb,
  type PushMessage,
  type SendPush,
  sendToUser,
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

/** For a push whose job retries it: the job runner writes the error line when the last try fails too. */
export const retriedPushLog: Log = (message) =>
  logJob({ level: 'warn', event: 'push_failed', message });

/**
 * `undefined` while the VAPID keys are not set (a user step): then nothing is pushed or marked. A malformed value turns
 * push off too, with one error line: it must not keep the whole API from starting. The error itself is not logged,
 * because web-push repeats the value in its message.
 */
export function createPush(
  env: Record<string, string | undefined> = process.env,
  log: typeof logJob = logJob,
): { vapid: VapidConfig; send: SendPush } | undefined {
  const vapid = vapidFromEnv(env);
  if (!vapid) return undefined;
  try {
    return { vapid, send: createSender(vapid, webpush) };
  } catch {
    log({
      level: 'error',
      event: 'push_config_invalid',
      message:
        'Push is off: VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY or VAPID_SUBJECT (mailto: or https:) is malformed',
    });
    return undefined;
  }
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
  ownerUserId: string,
  send: SendPush,
  items: T[],
  message: PushMessage,
  log?: Log,
): Promise<T[]> {
  if (items.length === 0) return [];
  const result = await sendToUser(db, ownerUserId, send, message, { log });
  return result.sent > 0 ? items : [];
}

export function highMatchNotifier(
  db: PushDb,
  ownerUserId: string,
  send: SendPush,
  log?: Log,
): NotifyHighMatches {
  return async (matches) =>
    (await deliver(db, ownerUserId, send, matches, highMatchMessage(matches), log)).map(
      (m) => m.id,
    );
}

export function criticalNotifier(
  db: PushDb,
  ownerUserId: string,
  send: SendPush,
  log?: Log,
): NotifyCritical {
  return (alerts) => deliver(db, ownerUserId, send, alerts, criticalMessage(alerts), log);
}

const TOPIC_LABEL = { dev: 'Dev', security: 'Security', economy: 'Economy' } as const;
const MAX_TITLE = 60;
const clip = (title: string) =>
  title.length > MAX_TITLE ? `${title.slice(0, MAX_TITLE - 1)}…` : title;

/** The top story of each topic that has one, one line each; null when the briefing has no story at all. */
export function briefingMessage(briefing: Briefing): PushMessage | null {
  const lines = TOPICS.flatMap((topic) => {
    const top = briefing.topics[topic]?.[0];
    return top ? [`${TOPIC_LABEL[topic]}: ${clip(top.title)}`] : [];
  });
  if (lines.length === 0) return null;
  return { title: 'Morning briefing', body: lines.join('\n'), url: '/briefing', tag: 'briefing' };
}

/**
 * Delivers the briefing push; one device that received it is enough. A briefing with no story has nothing to say, so it
 * counts as delivered and is not retried all morning. With no subscribed device (or only ones the push service no
 * longer knows) there is nobody to retry for.
 */
export function briefingNotifier(
  db: PushDb,
  ownerUserId: string,
  send: SendPush,
  log?: Log,
): NotifyBriefing {
  return async (briefing) => {
    const message = briefingMessage(briefing);
    if (!message) return 'delivered';
    const result = await sendToUser(db, ownerUserId, send, message, { log });
    if (result.sent > 0) return 'delivered';
    return result.failed > 0 ? 'failed' : 'no-device';
  };
}
