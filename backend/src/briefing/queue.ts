import type { Db } from '../routes/shared.js';
import type { JobLog, JobQueue } from '../standard/jobs.js';
import { type Briefing, makeBriefing, markBriefingNotified } from './store.js';

/**
 * Delivers the push for a briefing; true when it was delivered. Undefined while the push is off (no VAPID keys): the
 * briefing is then only stored and shown on the page.
 */
export type NotifyBriefing = (briefing: Briefing) => Promise<boolean>;

/** Default 07:30 Asia/Seoul, after the night's collectors and the summaries. `BRIEFING_CRON` sets another time. */
export const DEFAULT_BRIEFING_CRON = '30 7 * * *';

/**
 * The morning briefing: stores the top stories of each topic for today, then pushes it. A day's briefing is made once;
 * a retry after a failed push sends the same briefing again and only a delivered push sets `notified_at`.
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
      const delivered = await options.notify(briefing);
      if (delivered) await markBriefingNotified(db, briefing.day);
      else log({ level: 'error', event: 'briefing_push_failed', day: briefing.day });
      // A failed push throws so the job retries with backoff; the stored briefing is reused.
      if (!delivered) throw new Error('The briefing push was not delivered');
      return { day: briefing.day, pushed: true };
    },
  };
}
