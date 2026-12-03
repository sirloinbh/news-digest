import type { Http } from '../collect/types.js';
import type { Db } from '../routes/shared.js';
import type { JobLog, JobQueue } from '../standard/jobs.js';
import { fetchIndicators } from './ecos.js';
import { saveIndicators } from './store.js';

/**
 * The daily indicator run (after the Bank of Korea publishes, 09:20 Asia/Seoul on weekdays). Without the ECOS key the
 * job only logs that it skipped. A failure throws, so pg-boss retries with the shared backoff.
 */
export function indicatorQueue(db: Db, key: string | undefined, http: Http, log: JobLog): JobQueue {
  return {
    name: 'economy-indicators',
    policy: 'singleton',
    schedule: '20 9 * * 1-5',
    expireInSeconds: 120,
    async handler() {
      if (!key) {
        log({ event: 'indicators_skipped', reason: 'ECOS_API_KEY is not set' });
        return { skipped: true };
      }
      const points = await fetchIndicators(http, key);
      await saveIndicators(db, points);
      log({ event: 'indicators_done', points: points.length });
      return { points: points.length };
    },
  };
}
