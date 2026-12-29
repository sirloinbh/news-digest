import type { Pool } from 'pg';

import type { Db } from '../routes/shared.js';
import { withTransaction } from '../standard/db.js';
import { buildStories, type Ranked } from './rank.js';

/** A story whose articles are all older than this is left as it is: its grouping and score stop changing. */
export const WINDOW_DAYS = 7;
/** The advisory lock of the regroup and the prune (the issue that added it): any fixed number no other lock of this app uses. */
export const REGROUP_LOCK = 114;

type ArticleRow = {
  id: number;
  source_id: string;
  url: string;
  title: string;
  score: number | null;
  comments: number | null;
  published_at: Date | null;
  first_seen_at: Date;
  story_id: number | null;
};

/**
 * Regroups the last week of articles into stories and rescores them. Older articles come along when they share a link
 * or a story with a recent one, so a link that a second source brings up later joins its story (and its summary) instead
 * of starting a second one, and a story is never rescored from only some of its articles. A story keeps its id when any of its articles
 * already belonged to one (the lowest id wins when two stories merge), so links to a story stay stable. Stories left
 * without articles are deleted; the marks and the summary of a merged one move to the story that took its articles.
 * Safe to run again: the result depends only on the stored articles and the clock.
 *
 * Every collector calls this when it finishes, and several finish in the same minute. The whole regroup is one
 * transaction behind an advisory lock, so a second run waits and then reads what the first one committed.
 */
export function refreshStories(pool: Pick<Pool, 'connect'>, now = new Date()): Promise<number> {
  return withTransaction(pool as Pool, async (client) => {
    await client.query('SELECT pg_advisory_xact_lock($1)', [REGROUP_LOCK]);
    return regroup(client, now);
  });
}

async function regroup(db: Db, now: Date): Promise<number> {
  const result = await db.query<ArticleRow>(
    `WITH recent AS (
       SELECT url_key, story_id FROM articles WHERE COALESCE(published_at, first_seen_at) > $1::timestamptz
     )
     SELECT id, source_id, url, title, score, comments, published_at, first_seen_at, story_id
       FROM articles
      WHERE url_key IN (SELECT url_key FROM recent)
         OR story_id IN (SELECT story_id FROM recent WHERE story_id IS NOT NULL)`,
    [new Date(now.getTime() - WINDOW_DAYS * 86_400_000).toISOString()],
  );
  if (result.rows.length === 0) return 0;
  // BIGINT may arrive as a string when the pool has no int8 parser (tests); Number() keeps both working.
  const storyOf = new Map<number, number | null>();
  const articles: Ranked[] = result.rows.map((row) => {
    storyOf.set(Number(row.id), row.story_id === null ? null : Number(row.story_id));
    return {
      id: Number(row.id),
      sourceId: row.source_id,
      url: row.url,
      title: row.title,
      score: row.score,
      comments: row.comments,
      publishedAt: row.published_at,
      firstSeenAt: row.first_seen_at,
    };
  });
  const stories = buildStories(articles, now);

  const plan: {
    story_id: number | null;
    article_ids: number[];
    title: string;
    url: string;
    hot_score: number;
    source_count: number;
    published_at: string | null;
    first_seen_at: string;
  }[] = stories.map((story) => {
    const existing = story.articles
      .map((a) => storyOf.get(a.id))
      .filter((id): id is number => typeof id === 'number');
    return {
      story_id: existing.length > 0 ? Math.min(...existing) : null,
      article_ids: story.articles.map((a) => a.id),
      title: story.lead.title,
      url: story.lead.url,
      hot_score: story.hotScore,
      source_count: story.sourceCount,
      published_at: story.lead.publishedAt?.toISOString() ?? null,
      first_seen_at: new Date(
        Math.min(...story.articles.map((a) => a.firstSeenAt.getTime())),
      ).toISOString(),
    };
  });

  // Two groups cannot share a story id: when a story split in two, the first group keeps it and the rest start new ones.
  const used = new Set<number>();
  for (const entry of plan) {
    if (entry.story_id !== null && used.has(entry.story_id)) entry.story_id = null;
    if (entry.story_id !== null) used.add(entry.story_id);
  }
  const fresh = plan.filter((entry) => entry.story_id === null);
  if (fresh.length > 0) {
    const created = await db.query<{ id: number }>(
      `INSERT INTO stories (title, url, hot_score, source_count, published_at, first_seen_at)
       SELECT x.title, x.url, x.hot_score, x.source_count, x.published_at, x.first_seen_at
         FROM ROWS FROM (jsonb_to_recordset($1::jsonb) AS (
                title text, url text, hot_score double precision, source_count integer,
                published_at timestamptz, first_seen_at timestamptz)) WITH ORDINALITY
           AS x(title, url, hot_score, source_count, published_at, first_seen_at, place)
        ORDER BY x.place
       RETURNING id`,
      [JSON.stringify(fresh)],
    );
    // The identity values are handed out in ORDER BY order, so the sorted ids line up with `fresh`.
    const ids = created.rows.map((row) => Number(row.id)).sort((a, b) => a - b);
    fresh.forEach((entry, i) => (entry.story_id = ids[i]));
  }
  const payload = JSON.stringify(plan);
  await db.query(
    `UPDATE stories s
        SET title = x.title, url = x.url, hot_score = x.hot_score, source_count = x.source_count,
            published_at = x.published_at, updated_at = now()
       FROM jsonb_to_recordset($1::jsonb) AS x(
         story_id bigint, title text, url text, hot_score double precision, source_count integer,
         published_at timestamptz)
      WHERE s.id = x.story_id
        AND (s.title, s.url, s.hot_score, s.source_count, s.published_at)
            IS DISTINCT FROM (x.title, x.url, x.hot_score, x.source_count, x.published_at)`,
    [payload],
  );
  await db.query(
    `UPDATE articles a SET story_id = x.story_id
       FROM jsonb_to_recordset($1::jsonb) AS x(story_id bigint, article_ids jsonb),
            jsonb_array_elements_text(x.article_ids) AS member(id)
      WHERE a.id = member.id::bigint AND a.story_id IS DISTINCT FROM x.story_id`,
    [payload],
  );
  // Where the articles of each story went. A story that split keeps the first (hottest) one.
  const movedTo = new Map<number, number>();
  for (const entry of plan) {
    for (const id of entry.article_ids) {
      const from = storyOf.get(id);
      if (typeof from === 'number' && from !== entry.story_id && !movedTo.has(from))
        movedTo.set(from, entry.story_id!);
    }
  }
  if (movedTo.size > 0) await keepMergedState(db, movedTo);
  await db.query(
    'DELETE FROM stories s WHERE NOT EXISTS (SELECT 1 FROM articles a WHERE a.story_id = s.id)',
  );
  return plan.length;
}

/**
 * Moves what belongs to a story that is about to be deleted to the story that took its articles: the read and bookmark
 * marks (the earliest of each) and the summary, when the other story has none. A story that still has articles keeps
 * its own.
 */
async function keepMergedState(db: Db, movedTo: Map<number, number>): Promise<void> {
  // The lock waits for a bookmark that is being saved right now, so it is copied too.
  const gone = await db.query<{ id: number }>(
    `SELECT s.id FROM stories s
      WHERE s.id = ANY($1::bigint[]) AND NOT EXISTS (SELECT 1 FROM articles a WHERE a.story_id = s.id)
      ORDER BY s.id FOR UPDATE`,
    [[...movedTo.keys()]],
  );
  if (gone.rows.length === 0) return;
  const merged = JSON.stringify(
    gone.rows.map((row) => ({ old_id: Number(row.id), new_id: movedTo.get(Number(row.id)) })),
  );
  await db.query(
    `INSERT INTO story_state (story_id, read_at, bookmarked_at)
     SELECT x.new_id, MIN(st.read_at), MIN(st.bookmarked_at)
       FROM jsonb_to_recordset($1::jsonb) AS x(old_id bigint, new_id bigint)
       JOIN story_state st ON st.story_id = x.old_id
      GROUP BY x.new_id
     ON CONFLICT (story_id) DO UPDATE
        SET read_at = LEAST(story_state.read_at, EXCLUDED.read_at),
            bookmarked_at = LEAST(story_state.bookmarked_at, EXCLUDED.bookmarked_at)`,
    [merged],
  );
  await db.query(
    `UPDATE story_summaries m SET story_id = pick.new_id
       FROM (SELECT DISTINCT ON (x.new_id) x.new_id, x.old_id
               FROM jsonb_to_recordset($1::jsonb) AS x(old_id bigint, new_id bigint)
               JOIN story_summaries old ON old.story_id = x.old_id
              WHERE NOT EXISTS (SELECT 1 FROM story_summaries own WHERE own.story_id = x.new_id)
              ORDER BY x.new_id, old.summarized_at, x.old_id) pick
      WHERE m.story_id = pick.old_id`,
    [merged],
  );
}

export type TopStory = {
  id: number;
  title: string;
  url: string;
  hotScore: number;
  sourceCount: number;
  publishedAt: Date | null;
};

/** The hottest stories, as of the last refresh. */
export async function topStories(db: Db, limit = 20): Promise<TopStory[]> {
  const result = await db.query<{
    id: number;
    title: string;
    url: string;
    hot_score: number;
    source_count: number;
    published_at: Date | null;
  }>(
    `SELECT id, title, url, hot_score, source_count, published_at
       FROM stories ORDER BY hot_score DESC, published_at DESC NULLS LAST, id LIMIT $1`,
    [limit],
  );
  return result.rows.map((row) => ({
    id: row.id,
    title: row.title,
    url: row.url,
    hotScore: row.hot_score,
    sourceCount: row.source_count,
    publishedAt: row.published_at,
  }));
}
