import { urlKey } from '../collect/url.js';
import type { Db } from '../routes/shared.js';
import type { JobLog, JobQueue } from '../standard/jobs.js';
import { type Picked, pickStories } from './morning-brief.js';
import { JobOff, LimitReached, type SharedAi, SummaryFailed } from './shared-ai.js';

/**
 * When the job runs (Asia/Seoul), and how many calls the day may have had by the end of each run (#211). The first run is
 * for the brief of 07:15. The rest of the day is for stories that get hot later; the next brief can use those too. A
 * run that could not spend its part leaves it to the next one.
 */
const RUNS = [
  { hour: 6, callsByThen: 12 },
  { hour: 12, callsByThen: 16 },
  { hour: 18, callsByThen: 20 },
] as const;
const SUMMARY_CRON = `50 ${RUNS.map((run) => run.hour).join(',')} * * *`;
/** Calls a Seoul day at most: the cost estimate of #199 is for 20 summaries a day. */
const PER_DAY = RUNS[RUNS.length - 1].callsByThen;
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

/** The calls the day may have had after a run in this hour. */
export function callsBy(hour: number): number {
  return RUNS.filter((run) => run.hour <= hour).at(-1)?.callsByThen ?? RUNS[0].callsByThen;
}

/** The hottest story of every topic first, then the second of every topic, and so on. */
export function byTurns(picked: Picked[]): Picked['story'][] {
  const place = new Map<string, number>();
  return picked
    .map(({ topic, story }) => {
      const turn = place.get(topic) ?? 0;
      place.set(topic, turn + 1);
      return { turn, story };
    })
    .sort((a, b) => a.turn - b.turn)
    .map(({ story }) => story);
}

/**
 * Summarizes the stories that the next brief would take and that have no summary yet, within the daily token budget
 * (estimated tokens) and `maxCalls`, both counted per Seoul day in `summary_usage`. Returns how many were made and why
 * it stopped. A story whose answer is unusable stays without a summary and shows its original title and link; the next
 * run tries it again. When shared-ai itself fails the run stops and throws, so the job retries with backoff and no story
 * is charged for the outage.
 */
export async function summarizeTop(
  db: Db,
  ai: SharedAi,
  options: { dailyTokens: number; maxCalls?: number; log: JobLog },
): Promise<{ made: number; stopped: 'done' | 'budget' | 'limit' | 'off' }> {
  const used = await db.query<{ tokens: number; calls: number }>(
    `SELECT tokens, calls FROM summary_usage WHERE day = (now() AT TIME ZONE 'Asia/Seoul')::date`,
  );
  let spent = Number(used.rows[0]?.tokens ?? 0);
  let calls = used.rows[0]?.calls ?? 0;
  const maxCalls = Math.min(options.maxCalls ?? PER_DAY, PER_DAY);
  const failed = await db.query<{ story_id: number | string }>(
    `SELECT story_id FROM summary_failures
      WHERE attempts >= $1 AND failed_on = (now() AT TIME ZONE 'Asia/Seoul')::date`,
    [MAX_FAILURES_PER_DAY],
  );
  const leftAlone = new Set(failed.rows.map((row) => Number(row.story_id)));
  const stories = byTurns(await pickStories(db)).filter(
    (story) => !story.summary && !leftAlone.has(Number(story.id)),
  );
  let made = 0;
  for (const story of stories) {
    if (calls >= maxCalls || spent + CALL_RESERVE > options.dailyTokens) {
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
        sources: story.sources,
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
    schedule: SUMMARY_CRON,
    expireInSeconds: 900,
    async handler() {
      const now = await db.query<{ hour: number }>(
        `SELECT extract(hour FROM now() AT TIME ZONE 'Asia/Seoul')::int AS hour`,
      );
      const maxCalls = callsBy(now.rows[0].hour);
      const result = await summarizeTop(db, ai, { ...options, maxCalls });
      options.log({ event: 'summaries_done', ...result });
      return result;
    },
  };
}
