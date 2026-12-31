import type { Pool } from 'pg';

import type { Db } from '../routes/shared.js';
import { HttpError } from '../standard/http.js';
import { type JobLog, type JobQueue, NonRetryable } from '../standard/jobs.js';
import { ensureSource } from './ensure-source.js';
import {
  readConditional,
  recordFailure,
  recordNotModified,
  recordSuccess,
  saveItems,
} from './store.js';
import { refreshStories } from './stories.js';
import type { Adapter, Http } from './types.js';

const collectQueueName = (adapter: Adapter) => `collect-${adapter.id}`;

/**
 * One queue per source with its own cron. A run fetches, stores the new items and records the result on the
 * `sources` row. One source failing never touches another: each has its own queue, retries and dead letters. A 4xx
 * other than 429 and 408 ends the job at once (retrying cannot help); everything else retries with the shared backoff.
 */
export function collectQueue(
  db: Db & Pick<Pool, 'connect'>,
  adapter: Adapter,
  http: Http,
  log: JobLog,
): JobQueue {
  return {
    name: collectQueueName(adapter),
    policy: 'singleton',
    schedule: adapter.cron,
    expireInSeconds: 120,
    async handler() {
      const source = { id: adapter.id, name: adapter.name };
      try {
        // The articles point at the source row, so it has to exist before the first save.
        await ensureSource(db, source);
        const result = await adapter.fetch(http, await readConditional(db, adapter.id));
        if (result.notModified) {
          await recordNotModified(db, source);
          log({ event: 'collect_not_modified', source: adapter.id });
          return { notModified: true };
        }
        const added = await saveItems(db, adapter.id, result.items, {
          recurring: adapter.recurring,
        });
        if (adapter.retentionDays !== undefined) {
          await db.query(
            'DELETE FROM articles WHERE source_id = $1 AND first_seen_at < now() - make_interval(days => $2::int)',
            [adapter.id, adapter.retentionDays],
          );
        }
        await recordSuccess(db, source, {
          itemCount: result.items.length,
          etag: result.etag,
          lastModified: result.lastModified,
        });
        log({
          event: 'collect_done',
          source: adapter.id,
          fetched: result.items.length,
          added,
          ...(result.skipped ? { skipped: result.skipped } : {}),
        });
        // Grouping and scoring never fail the fetch: the items are stored, and the next run regroups them. This also runs
        // when the fetch changed nothing: a story keeps the last score it got when it leaves the 7-day window, so
        // skipped runs would leave it with a score that is too high for its age.
        await refreshStories(db).catch((error: unknown) =>
          log({
            level: 'error',
            event: 'stories_failed',
            source: adapter.id,
            message: (error instanceof Error ? error.message : String(error)).slice(0, 200),
          }),
        );
        return { fetched: result.items.length, added };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        await recordFailure(db, source, message).catch(() => undefined);
        // A warning: a retry may still work. The job runner writes the error line when the job really fails.
        log({
          level: 'warn',
          event: 'collect_failed',
          source: adapter.id,
          message: message.slice(0, 200),
        });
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
