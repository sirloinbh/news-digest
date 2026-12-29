import type { Db } from '../routes/shared.js';
import type { JobLog, JobQueue } from '../standard/jobs.js';
import { type Briefing, makeBriefing, markBriefingNotified } from './store.js';

/**
 * What became of a briefing push. `no-device`: nobody is subscribed, which is a choice and not a failure. `no-story`:
 * the briefing is empty, so nothing was sent.
 */
type BriefingPush = 'delivered' | 'no-device' | 'no-story' | 'failed';

/**
 * Delivers the push for a briefing. Undefined while the push is off (no VAPID keys): the briefing is then only stored
 * and shown on the page.
 */
export type NotifyBriefing = (briefing: Briefing) => Promise<BriefingPush>;

/** Default 07:30 Asia/Seoul, after the night's collectors and the summaries. `BRIEFING_CRON` sets another time. */
export const DEFAULT_BRIEFING_CRON = '30 7 * * *';

/**
 * The morning briefing: stores the top stories of each topic for today, then pushes it. A day's briefing is made once;
 * a retry after a failed push sends the same briefing again and only a delivered push sets `notified_at`. A briefing
 * without any story is not marked, so a later run that day can fill it in and push it.
 */
export function briefingQueue(
  db: Db,
  log: JobLog,
  options: { cron?: string; notify?: NotifyBriefing } = {},
): JobQueue {
  return {
    name: 'briefing',
    policy: 'singleton',
    schedule: options.cron || DEFAULT_BRIEFING_CRON,
    expireInSeconds: 300,
    async handler() {
      const briefing = await makeBriefing(db);
      if (briefing.notified) return { day: briefing.day, pushed: false, reason: 'already pushed' };
      if (!options.notify) {
        log({ event: 'briefing_stored', day: briefing.day, push: 'no channel' });
        return { day: briefing.day, pushed: false, reason: 'no push channel' };
      }
      const push = await options.notify(briefing);
      if (push === 'no-device') {
        log({ event: 'briefing_stored', day: briefing.day, push: 'no subscribed device' });
        return { day: briefing.day, pushed: false, reason: 'no subscribed device' };
      }
      if (push === 'no-story') {
        log({ event: 'briefing_stored', day: briefing.day, push: 'no story' });
        return { day: briefing.day, pushed: false, reason: 'no story' };
      }
      // A failed push throws so the job retries with backoff; the stored briefing is reused.
      if (push === 'failed') throw new Error('The briefing push was not delivered');
      await markBriefingNotified(db, briefing.day);
      return { day: briefing.day, pushed: true };
    },
  };
}
