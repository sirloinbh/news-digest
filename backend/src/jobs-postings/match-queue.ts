import type { Db } from '../routes/shared.js';
import { HttpError } from '../standard/http.js';
import { type JobLog, type JobQueue, NonRetryable } from '../standard/jobs.js';
import type { CareerClient } from './career.js';
import { HIGH_MATCH, scorePosting } from './match.js';
import {
  type HighMatch,
  listOpenForMatching,
  listUnnotifiedHighMatches,
  markNotified,
  saveMatches,
} from './store.js';

/**
 * Delivers a push for new high matches and returns the ids it delivered. Only those get `notified_at`, so a push that
 * could not be sent is tried again on the next run. Undefined while no push channel is set up.
 */
export type NotifyHighMatches = (matches: HighMatch[]) => Promise<number[]>;

/**
 * The daily match run (#18): read the owner's skills and years through shared-ai, score every open posting, then push
 * the new high matches. Without a career client (no service token yet, a user step) the run does nothing and says so
 * in the log. A shared-ai 4xx other than 408 and 429 ends the job at once; other failures retry.
 */
export function matchQueue(
  db: Db,
  career: CareerClient | undefined,
  log: JobLog,
  notify?: NotifyHighMatches,
): JobQueue {
  return {
    name: 'jobs-match',
    policy: 'singleton',
    schedule: '30 8 * * *',
    expireInSeconds: 300,
    async handler() {
      if (!career) {
        log({ event: 'jobs_match_skipped', reason: 'AI_SERVICE_TOKEN is not set' });
        return { skipped: 'no career client' };
      }
      try {
        const profile = await career.profile();
        const open = await listOpenForMatching(db);
        const matches = open.map((posting) => ({
          id: posting.id,
          ...scorePosting(posting, profile),
        }));
        await saveMatches(db, matches);
        const high = await listUnnotifiedHighMatches(db, HIGH_MATCH);
        let pushed = 0;
        if (high.length > 0 && notify) {
          const delivered = await notify(high);
          await markNotified(db, delivered);
          pushed = delivered.length;
        }
        log({
          event: 'jobs_match_done',
          scored: matches.length,
          high: high.length,
          pushed,
          pushConfigured: Boolean(notify),
        });
        return { scored: matches.length, high: high.length, pushed };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        // A warning: a retry may still work. The job runner writes the error line when the job really fails.
        log({ level: 'warn', event: 'jobs_match_failed', message: message.slice(0, 200) });
        if (
          error instanceof HttpError &&
          error.status >= 400 &&
          error.status < 500 &&
          ![408, 429].includes(error.status)
        ) {
          throw new NonRetryable(message);
        }
        throw error;
      }
    },
  };
}
