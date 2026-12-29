import { ensureSource } from '../collect/ensure-source.js';
import { recordFailure, recordSuccess } from '../collect/store.js';
import type { Http } from '../collect/types.js';
import type { Db } from '../routes/shared.js';
import { HttpError } from '../standard/http.js';
import { type JobLog, type JobQueue, NonRetryable } from '../standard/jobs.js';
import { matchesFilters } from './filters.js';
import { readFilters, savePostings } from './store.js';
import type { PostingAdapter } from './types.js';

/**
 * One queue per posting source, like the article queues (collect/queue.ts). Without the key (a user step, #15) or
 * without keywords the run does nothing and says so in the log; it is not a failure. A 4xx other than 408 and 429 ends
 * the job at once. The key is read when the job runs and is never logged or stored.
 */
export function postingQueue(
  db: Db,
  adapter: PostingAdapter,
  http: Http,
  log: JobLog,
  env: NodeJS.ProcessEnv = process.env,
): JobQueue {
  const source = { id: adapter.id, name: adapter.name };
  return {
    name: `jobs-${adapter.id}`,
    policy: 'singleton',
    schedule: adapter.cron,
    expireInSeconds: 300,
    async handler() {
      const key = adapter.keyEnv ? (env[adapter.keyEnv] ?? '') : '';
      if (adapter.keyEnv && !key) {
        log({ event: 'jobs_skipped', source: adapter.id, reason: `${adapter.keyEnv} is not set` });
        return { skipped: 'no key' };
      }
      const filters = await readFilters(db);
      if (adapter.needsKeywords && filters.keywords.length === 0) {
        log({ event: 'jobs_skipped', source: adapter.id, reason: 'no keywords set' });
        return { skipped: 'no keywords' };
      }
      const startedAt = new Date();
      try {
        const result = await adapter.fetch(http, key, filters.keywords);
        const postings = adapter.needsKeywords
          ? result.postings.filter((posting) => matchesFilters(posting, filters))
          : result.postings;
        await ensureSource(db, source);
        const saved = await savePostings(db, adapter.id, postings, {
          startedAt,
          complete: result.complete,
        });
        await recordSuccess(db, source, {
          itemCount: postings.length,
          etag: null,
          lastModified: null,
        });
        log({ event: 'jobs_done', source: adapter.id, fetched: postings.length, ...saved });
        return { fetched: postings.length, ...saved };
      } catch (error) {
        const raw = error instanceof Error ? error.message : String(error);
        const message = key ? raw.replaceAll(key, '***') : raw;
        await recordFailure(db, source, message).catch(() => undefined);
        // A warning: a retry may still work. The job runner writes the error line when the job really fails.
        log({
          level: 'warn',
          event: 'jobs_failed',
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
