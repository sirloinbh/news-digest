import { AI_BLOCKED_SOURCES, SHORT_KEPT_SOURCES } from '../collect/sources/economy-news.js';
import { WINDOW_DAYS } from '../collect/stories.js';
import { readHeldWords } from '../economy/holdings.js';
import type { Db } from '../routes/shared.js';
import { type FeedSettings, keywordPattern, readSettings } from './settings.js';
import { NON_DEV_SOURCES, type Topic, topicSources } from './topics.js';

export type FeedItem = {
  id: number;
  title: string;
  url: string;
  /** The Korean summary; null while the story has none (the screen then shows only the title and link). */
  summary: string | null;
  tags: string[];
  sources: string[];
  hotScore: number;
  publishedAt: string | null;
  read: boolean;
  bookmarked: boolean;
  /** True when the title, summary or tags mention one of my stack keywords. */
  stack: boolean;
  /** True when the title, summary or tags name a security I hold in mock-trading (the Economy tab only). */
  held: boolean;
};

export type FeedQuery = {
  topic: Topic;
  q: string;
  bookmarked: boolean;
  unread: boolean;
  limit: number;
  offset: number;
  /** The result goes to an AI (shared-ai tools): stories with an article from `AI_BLOCKED_SOURCES` are left out. */
  forAi?: boolean;
  /**
   * The result is stored for good (the briefing): stories known only from `SHORT_KEPT_SOURCES` are left out, because
   * their title and link may be kept for a short time only. With another source the story shows that source's title and
   * link (rank.ts `lead`), so it stays.
   */
  toKeep?: boolean;
  /** Only stories published in the last `FRESH_HOURS`. */
  freshOnly?: boolean;
};

type Row = {
  id: number;
  title: string;
  url: string;
  summary_ko: string | null;
  summary_tags: string[] | null;
  sources: string[] | null;
  hot_score: number;
  published_at: Date | null;
  read_at: Date | null;
  bookmarked_at: Date | null;
  stack: boolean;
  held: boolean;
};

/** A story about my stack ranks as if it were this much hotter. */
const STACK_BOOST = 1.5;
/** A story that names a held security comes first only while it is this new; after that its score decides. */
const FRESH_HOURS = 48;
const FRESH = `COALESCE(s.published_at, s.first_seen_at) > now() - interval '${FRESH_HOURS} hours'`;
/** The stories that are still regrouped and scored; an older one keeps its last score, so it says nothing any more. */
const SCORED = `COALESCE(s.published_at, s.first_seen_at) > now() - interval '${WINDOW_DAYS} days'`;

/** Escapes `%`, `_` and `\` so a search term is matched literally by ILIKE. */
const likePattern = (term: string) => `%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/** What the stack and mute keywords are matched against: the title, the Korean summary and its tags. */
const TEXT = "(s.title || ' ' || COALESCE(m.summary_ko, '') || ' ' || COALESCE(m.tags::text, ''))";

/**
 * The conditions that decide which stories a feed list holds, for a query over `stories s`, `story_summaries m` and
 * `story_state st`. `add` stores a parameter and returns its placeholder.
 */
function listConditions(
  query: Omit<FeedQuery, 'limit' | 'offset'>,
  settings: FeedSettings,
  add: (value: unknown) => string,
): string[] {
  const mutedPattern = keywordPattern(settings.muted);
  const where: string[] = [];
  if (query.topic === 'dev') {
    where.push(
      `EXISTS (SELECT 1 FROM articles a WHERE a.story_id = s.id AND a.source_id <> ALL(${add([...NON_DEV_SOURCES])}::text[]))`,
    );
  } else {
    where.push(
      `EXISTS (SELECT 1 FROM articles a WHERE a.story_id = s.id AND a.source_id = ANY(${add([...topicSources(query.topic)])}::text[]))`,
    );
  }
  if (query.forAi) {
    where.push(
      `NOT EXISTS (SELECT 1 FROM articles a WHERE a.story_id = s.id AND a.source_id = ANY(${add([...AI_BLOCKED_SOURCES])}::text[]))`,
    );
  }
  if (query.toKeep) {
    where.push(
      `EXISTS (SELECT 1 FROM articles a WHERE a.story_id = s.id AND a.source_id <> ALL(${add([...SHORT_KEPT_SOURCES])}::text[]))`,
    );
  }
  if (query.freshOnly) where.push(FRESH);
  else if (!query.q && !query.bookmarked) where.push(SCORED);
  if (query.q) {
    const pattern = add(likePattern(query.q));
    where.push(`(s.title ILIKE ${pattern} OR m.summary_ko ILIKE ${pattern})`);
  }
  if (query.bookmarked) where.push('st.bookmarked_at IS NOT NULL');
  // A muted keyword hides a story everywhere except in the bookmarked view, so a saved story never disappears.
  else if (mutedPattern) where.push(`NOT (${TEXT} ~* ${add(mutedPattern)})`);
  if (query.unread) where.push('st.read_at IS NULL');
  return where;
}

/**
 * One page of the feed: the hottest stories of a topic, with the summary, the read and bookmark state and the source
 * names. The search matches titles and summaries. `dev` is every story that has an article from a source that no
 * other topic lists; the other topics need an article from one of their sources. Only a search and the bookmarks look
 * at stories older than the scored window.
 */
export async function listFeed(db: Db, query: FeedQuery): Promise<FeedItem[]> {
  const params: unknown[] = [];
  const add = (value: unknown) => {
    params.push(value);
    return `$${params.length}`;
  };
  const settings = await readSettings(db);
  const stackPattern = keywordPattern(settings.stack);
  const stackTest = stackPattern ? `${TEXT} ~* ${add(stackPattern)}` : 'FALSE';
  // Holdings matter on the Economy tab only. The words come from my own holdings, so they are plain keywords.
  const heldPattern = query.topic === 'economy' ? keywordPattern(await readHeldWords(db)) : null;
  const heldTest = heldPattern ? `${TEXT} ~* ${add(heldPattern)}` : 'FALSE';
  const where = listConditions(query, settings, add);
  const limit = add(query.limit);
  const offset = add(query.offset);
  const result = await db.query<Row>(
    `SELECT s.id, s.title, s.url, m.summary_ko, m.tags AS summary_tags, s.hot_score, s.published_at,
            st.read_at, st.bookmarked_at, (${stackTest}) AS stack, (${heldTest}) AS held,
            (SELECT array_agg(DISTINCT src.name ORDER BY src.name) FROM articles a JOIN sources src ON src.id = a.source_id
              WHERE a.story_id = s.id) AS sources
       FROM stories s
       LEFT JOIN story_summaries m ON m.story_id = s.id
       LEFT JOIN story_state st ON st.story_id = s.id
      WHERE ${where.join(' AND ')}
      ORDER BY (CASE WHEN ${heldTest} AND ${FRESH} THEN 1 ELSE 0 END) DESC,
               s.hot_score * (CASE WHEN ${stackTest} THEN ${STACK_BOOST} ELSE 1 END) DESC,
               s.published_at DESC NULLS LAST, s.id
      LIMIT ${limit} OFFSET ${offset}`,
    params,
  );
  return result.rows.map((row) => ({
    id: Number(row.id),
    title: row.title,
    url: row.url,
    summary: row.summary_ko,
    tags: row.summary_tags ?? [],
    sources: row.sources ?? [],
    hotScore: Number(row.hot_score),
    publishedAt: row.published_at ? row.published_at.toISOString() : null,
    read: row.read_at !== null,
    bookmarked: row.bookmarked_at !== null,
    stack: row.stack,
    held: row.held,
  }));
}

/** Sets the read and/or bookmark flag of a story. Returns false when the story does not exist. */
export async function setStoryState(
  db: Db,
  id: number,
  state: { read?: boolean; bookmarked?: boolean },
): Promise<boolean> {
  const exists = await db.query('SELECT 1 FROM stories WHERE id = $1', [id]);
  if ((exists.rowCount ?? 0) === 0) return false;
  await db.query('INSERT INTO story_state (story_id) VALUES ($1) ON CONFLICT DO NOTHING', [id]);
  if (state.read !== undefined) {
    await db.query(
      `UPDATE story_state SET read_at = CASE WHEN $2::boolean THEN COALESCE(read_at, now()) END WHERE story_id = $1`,
      [id, state.read],
    );
  }
  if (state.bookmarked !== undefined) {
    await db.query(
      `UPDATE story_state SET bookmarked_at = CASE WHEN $2::boolean THEN COALESCE(bookmarked_at, now()) END WHERE story_id = $1`,
      [id, state.bookmarked],
    );
  }
  return true;
}

/** The database clock. Read it before a list, so a story that is stored meanwhile counts as newer than that list. */
export async function feedClock(db: Db): Promise<string> {
  const result = await db.query<{ now: Date }>('SELECT now() AS now');
  return result.rows[0].now.toISOString();
}

/**
 * Marks every unread story of a topic as read: the ones its list shows on all its pages, first seen up to `loadedAt`,
 * so a story that came in after the list was loaded stays unread. `readAt` names this change for `undoMarkAllRead`;
 * it is null when nothing was unread.
 */
export async function markAllRead(
  db: Db,
  topic: Topic,
  loadedAt: string,
): Promise<{ count: number; readAt: string | null }> {
  const params: unknown[] = [];
  const add = (value: unknown) => {
    params.push(value);
    return `$${params.length}`;
  };
  const where = listConditions(
    { topic, q: '', bookmarked: false, unread: true },
    await readSettings(db),
    add,
  );
  where.push(`s.first_seen_at <= ${add(loadedAt)}::timestamptz`);
  // Whole milliseconds, because the time goes to the browser and comes back for the undo.
  const result = await db.query<{ read_at: Date }>(
    `INSERT INTO story_state (story_id, read_at)
     SELECT s.id, date_trunc('milliseconds', now())
       FROM stories s
       LEFT JOIN story_summaries m ON m.story_id = s.id
       LEFT JOIN story_state st ON st.story_id = s.id
      WHERE ${where.join(' AND ')}
     ON CONFLICT (story_id) DO UPDATE SET read_at = EXCLUDED.read_at WHERE story_state.read_at IS NULL
     RETURNING read_at`,
    params,
  );
  return { count: result.rows.length, readAt: result.rows[0]?.read_at.toISOString() ?? null };
}

/** Marks the stories of one `markAllRead` as unread again. A story whose state changed since then is left alone. */
export async function undoMarkAllRead(db: Db, readAt: string): Promise<{ count: number }> {
  const result = await db.query(
    'UPDATE story_state SET read_at = NULL WHERE read_at = $1::timestamptz',
    [readAt],
  );
  return { count: result.rowCount ?? 0 };
}
