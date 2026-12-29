import type { Pool } from 'pg';

import { withTransaction } from '../standard/db.js';
import type { JobLog, JobQueue } from '../standard/jobs.js';
import { REGROUP_LOCK } from './stories.js';

/**
 * Articles and stories are deleted this many days after their source last listed them (docs/sources.md). Longer than
 * the feed window on purpose: the search still finds them.
 */
export const RETENTION_DAYS = 90;

/**
 * Deletes the old stories that are not bookmarked, with their articles, summary and read mark, and the old articles
 * that never got a story. A story goes as a whole or not at all: while one of its articles is still listed, all stay.
 * The age is the last time a source listed the article and not its publish date, because a feed that still carries an
 * old entry would only store it again on the next run.
 */
export function pruneStories(
  pool: Pick<Pool, 'connect'>,
  days = RETENTION_DAYS,
): Promise<{ stories: number; articles: number }> {
  return withTransaction(pool as Pool, async (client) => {
    // No regroup moves articles between stories meanwhile, and no bookmark is set on a story that is about to go.
    await client.query('SELECT pg_advisory_xact_lock($1)', [REGROUP_LOCK]);
    await client.query('LOCK TABLE story_state IN SHARE ROW EXCLUSIVE MODE');
    const old = await client.query<{ id: number }>(
      `SELECT a.story_id AS id FROM articles a
        WHERE a.story_id IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM story_state st
                           WHERE st.story_id = a.story_id AND st.bookmarked_at IS NOT NULL)
        GROUP BY a.story_id
       HAVING MAX(a.last_seen_at) < now() - make_interval(days => $1::int)`,
      [days],
    );
    const ids = old.rows.map((row) => row.id);
    const articles = await client.query(
      `DELETE FROM articles
        WHERE story_id = ANY($1::bigint[])
           OR (story_id IS NULL AND last_seen_at < now() - make_interval(days => $2::int))`,
      [ids, days],
    );
    const stories = await client.query('DELETE FROM stories WHERE id = ANY($1::bigint[])', [ids]);
    return { stories: stories.rowCount ?? 0, articles: articles.rowCount ?? 0 };
  });
}

/** Once a day, at a quiet hour before the morning briefing. */
export function pruneQueue(pool: Pick<Pool, 'connect'>, log: JobLog): JobQueue {
  return {
    name: 'prune-stories',
    policy: 'singleton',
    schedule: '15 4 * * *',
    expireInSeconds: 300,
    async handler() {
      const deleted = await pruneStories(pool);
      log({ event: 'prune_done', ...deleted });
      return deleted;
    },
  };
}
