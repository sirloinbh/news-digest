import { ensureSource } from '../collect/ensure-source.js';
import {
  readConditional,
  recordFailure,
  recordNotModified,
  recordSuccess,
} from '../collect/store.js';
import type { Http } from '../collect/types.js';
import type { Db } from '../routes/shared.js';
import { HttpError } from '../standard/http.js';
import { type JobLog, type JobQueue, NonRetryable } from '../standard/jobs.js';
import { hasExploitedCves, saveAdvisories, saveExploitedCves } from './store.js';
import type { AdvisoryAdapter } from './types.js';

/**
 * One queue per advisory source, like the article queues (collect/queue.ts): its own cron, retries and dead letters,
 * and a 4xx other than 408 and 429 ends the job at once. One source failing never touches another.
 */
export function advisoryQueue(db: Db, adapter: AdvisoryAdapter, http: Http, log: JobLog): JobQueue {
  const source = { id: adapter.id, name: adapter.name };
  return {
    name: `security-${adapter.id}`,
    policy: 'singleton',
    schedule: adapter.cron,
    expireInSeconds: 120,
    async handler() {
      try {
        await ensureSource(db, source);
        // While the list of exploited CVEs is empty, ask for the whole answer: a 304 would leave it empty.
        const conditional =
          adapter.listsExploitedCves && !(await hasExploitedCves(db))
            ? { etag: null, lastModified: null }
            : await readConditional(db, adapter.id);
        const result = await adapter.fetch(http, conditional);
        if (result.notModified) {
          await recordNotModified(db, source);
          log({ event: 'security_not_modified', source: adapter.id });
          return { notModified: true };
        }
        const added = await saveAdvisories(db, adapter.id, result.advisories);
        // Before recordSuccess: the stored ETag must not skip a list that was not saved.
        await saveExploitedCves(db, result.exploitedCves ?? []);
        await recordSuccess(db, source, {
          itemCount: result.advisories.length,
          etag: result.etag,
          lastModified: result.lastModified,
        });
        log({
          event: 'security_done',
          source: adapter.id,
          fetched: result.advisories.length,
          added,
        });
        return { fetched: result.advisories.length, added };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        await recordFailure(db, source, message).catch(() => undefined);
        // A warning: a retry may still work. The job runner writes the error line when the job really fails.
        log({
          level: 'warn',
          event: 'security_failed',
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
