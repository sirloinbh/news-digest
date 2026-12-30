import { AI_BLOCKED_SOURCES } from '../collect/sources/economy-news.js';
import { urlKey } from '../collect/url.js';
import type { Db } from '../routes/shared.js';
import type { JobLog, JobQueue } from '../standard/jobs.js';
import { JobOff, LimitReached, type SharedAi, SummaryFailed } from './shared-ai.js';

/** Only the hottest stories get a summary (AGENTS.project.md "Budgets"). */
const TOP_COUNT = 20;
/** A run summarizes at most this many stories, so one run stays short and a failing service is not hammered. */
const PER_RUN = 8;
/** Calls a Seoul day at most: the cost estimate of #199 is for 20 summaries a day. */
const PER_DAY = 20;
/** A story whose calls failed this many times in one Seoul day is left alone until tomorrow. */
const MAX_FAILURES_PER_DAY = 2;
/** Worst case for one call, checked against the budget before it is made. */
const CALL_RESERVE = 1500;
const FOREIGN_KEY_VIOLATION = '23503';

/**
 * Runs an insert that points at a story. Null when the story is gone: the regroup merges and deletes stories while a
 * summary call is running, and that is no failure.
 */
async function unlessStoryGone<T>(insert: Promise<T>): Promise<T | null> {
  try {
    return await insert;
  } catch (error) {
    if ((error as { code?: unknown }).code === FOREIGN_KEY_VIOLATION) return null;
    throw error;
  }
}

/** Adds one call and its tokens to today's total. The total does not depend on the story still being there. */
async function recordUsage(db: Db, tokens: number): Promise<void> {
  await db.query(
    `INSERT INTO summary_usage (day, tokens, calls) VALUES ((now() AT TIME ZONE 'Asia/Seoul')::date, $1, 1)
     ON CONFLICT (day) DO UPDATE SET tokens = summary_usage.tokens + EXCLUDED.tokens, calls = summary_usage.calls + 1`,
    [tokens],
  );
}

type Candidate = { id: number; url: string; sources: string };

/**
 * Summarizes the top stories that have no summary yet, within the daily token budget (estimated tokens) and `PER_DAY`,
 * both counted per Seoul day in `summary_usage`. Returns how many were made and why it stopped. A story whose answer is
 * unusable stays without a summary and shows its original title and link; the next run tries it again. When shared-ai
 * itself fails the run stops and throws, so the job retries with backoff and no story is charged for the outage.
 */
export async function summarizeTop(
  db: Db,
  ai: SharedAi,
  options: { dailyTokens: number; log: JobLog },
): Promise<{ made: number; stopped: 'done' | 'budget' | 'limit' | 'off' }> {
  const used = await db.query<{ tokens: number; calls: number }>(
    `SELECT tokens, calls FROM summary_usage WHERE day = (now() AT TIME ZONE 'Asia/Seoul')::date`,
  );
  let spent = Number(used.rows[0]?.tokens ?? 0);
  let calls = used.rows[0]?.calls ?? 0;
  const top = await db.query<Candidate>(
    `SELECT s.id, s.url,
            (SELECT string_agg(DISTINCT src.name, ', ') FROM articles a JOIN sources src ON src.id = a.source_id
              WHERE a.story_id = s.id) AS sources
       FROM (SELECT id, url, hot_score, published_at FROM stories ORDER BY hot_score DESC, published_at DESC NULLS LAST, id LIMIT $1) s
      WHERE NOT EXISTS (SELECT 1 FROM story_summaries m WHERE m.story_id = s.id)
        AND NOT EXISTS (SELECT 1 FROM articles a WHERE a.story_id = s.id AND a.source_id = ANY($3::text[]))
        AND NOT EXISTS (SELECT 1 FROM summary_failures x
                         WHERE x.story_id = s.id AND x.attempts >= $4
                           AND x.failed_on = (now() AT TIME ZONE 'Asia/Seoul')::date)
      ORDER BY s.hot_score DESC, s.published_at DESC NULLS LAST, s.id
      LIMIT $2`,
    [TOP_COUNT, PER_RUN, [...AI_BLOCKED_SOURCES], MAX_FAILURES_PER_DAY],
  );
  let made = 0;
  for (const story of top.rows) {
    if (calls >= PER_DAY || spent + CALL_RESERVE > options.dailyTokens) {
      options.log({ event: 'summaries_budget_spent', spent, calls, made });
      return { made, stopped: 'budget' };
    }
    const key = urlKey(story.url);
    if (!key) continue;
    // The same link under another story id was summarized already: skip it before spending tokens.
    const known = await db.query('SELECT 1 FROM story_summaries WHERE url_key = $1', [key]);
    if ((known.rowCount ?? 0) > 0) continue;
    const title = await db.query<{ title: string }>('SELECT title FROM stories WHERE id = $1', [
      story.id,
    ]);
    // Merged into another story since the list was read: nothing to summarize, so no call is paid for.
    if (!title.rows[0]) continue;
    try {
      const result = await ai.summarize({
        title: title.rows[0].title,
        url: story.url,
        sources: (story.sources ?? '').split(', ').filter(Boolean),
      });
      spent += result.tokens;
      calls++;
      await recordUsage(db, result.tokens);
      // ON CONFLICT: the same link under another story id was summarized already, so nothing is stored twice.
      const save = (storyId: number) =>
        unlessStoryGone(
          db.query(
            `INSERT INTO story_summaries (story_id, url_key, summary_ko, tags, model, tokens)
             VALUES ($1, $2, $3, $4::jsonb, $5, $6) ON CONFLICT DO NOTHING`,
            [
              storyId,
              key,
              result.summary,
              JSON.stringify(result.tags),
              result.model,
              result.tokens,
            ],
          ),
        );
      let saved = await save(story.id);
      if (!saved) {
        // Merged into another story during the call: the paid summary goes to the story that has the link now.
        const holder = await db.query<{ story_id: number }>(
          'SELECT story_id FROM articles WHERE url_key = $1 AND story_id IS NOT NULL LIMIT 1',
          [key],
        );
        if (holder.rows[0]) saved = await save(holder.rows[0].story_id);
      }
      if (!saved) options.log({ event: 'summary_story_gone', story: story.id });
      else if ((saved.rowCount ?? 0) > 0) made++;
    } catch (error) {
      if (error instanceof LimitReached) {
        options.log({ level: 'error', event: 'summaries_limit_reached' });
        return { made, stopped: 'limit' };
      }
      if (error instanceof JobOff) return { made, stopped: 'off' };
      if (!(error instanceof SummaryFailed)) throw error;
      // One story failing must not stop the rest: remember it (its tokens count against the budget) and go on.
      const { tokens } = error;
      spent += tokens;
      if (tokens > 0) {
        calls++;
        await recordUsage(db, tokens);
      }
      await unlessStoryGone(
        db.query(
          `INSERT INTO summary_failures (story_id, attempts, tokens) VALUES ($1, 1, $2)
           ON CONFLICT (story_id, failed_on)
           DO UPDATE SET attempts = summary_failures.attempts + 1, tokens = summary_failures.tokens + $2`,
          [story.id, tokens],
        ),
      );
      options.log({
        level: 'error',
        event: 'summary_failed',
        story: story.id,
        message: error.message.slice(0, 200),
      });
    }
  }
  return { made, stopped: 'done' };
}

export function summaryQueue(
  db: Db,
  ai: SharedAi,
  options: { dailyTokens: number; log: JobLog },
): JobQueue {
  return {
    name: 'summarize-top',
    policy: 'singleton',
    schedule: '10,40 * * * *',
    expireInSeconds: 900,
    async handler() {
      const result = await summarizeTop(db, ai, options);
      options.log({ event: 'summaries_done', ...result });
      return result;
    },
  };
}
