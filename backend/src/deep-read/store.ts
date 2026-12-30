import type { Db } from '../routes/shared.js';
import type { Article } from './articles.js';

type DeepRead = {
  title: string;
  url: string;
  author: string | null;
  minutes: number;
  notes: string;
};
/** `older` and `newer` are the nearest weeks that have notes, or null. */
export type DeepReadWeek = {
  week: string;
  older: string | null;
  newer: string | null;
  articles: DeepRead[];
};

/** The Monday of the current week in Seoul. */
const THIS_WEEK = `date_trunc('week', now() AT TIME ZONE 'Asia/Seoul')::date`;

export async function countWeek(db: Db): Promise<number> {
  const result = await db.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM deep_reads WHERE week = ${THIS_WEEK}`,
  );
  return result.rows[0].n;
}

/** Every article that has notes. */
export async function knownUrls(db: Db): Promise<Set<string>> {
  const result = await db.query<{ url: string }>('SELECT url FROM deep_reads');
  return new Set(result.rows.map((row) => row.url));
}

export async function saveNotes(db: Db, article: Article, notes: string): Promise<void> {
  await db.query(
    `INSERT INTO deep_reads (url, week, title, author, reading_minutes, notes)
     VALUES ($1, ${THIS_WEEK}, $2, $3, $4, $5) ON CONFLICT (url) DO NOTHING`,
    [article.url, article.title, article.author, article.minutes, notes],
  );
}

/** The notes of a week (any day of it), or of the latest week when `day` is null. Null when there are none. */
export async function readWeek(db: Db, day: string | null): Promise<DeepReadWeek | null> {
  const found = await db.query<{ week: string; older: string | null; newer: string | null }>(
    `SELECT w.week::text AS week,
            (SELECT max(week)::text FROM deep_reads WHERE week < w.week) AS older,
            (SELECT min(week)::text FROM deep_reads WHERE week > w.week) AS newer
       FROM (SELECT max(week) AS week FROM deep_reads
              WHERE $1::date IS NULL OR week = date_trunc('week', $1::date)::date) w
      WHERE w.week IS NOT NULL`,
    [day],
  );
  const row = found.rows[0];
  if (!row) return null;
  const articles = await db.query<DeepRead>(
    `SELECT title, url, author, reading_minutes AS minutes, notes FROM deep_reads
      WHERE week = $1 ORDER BY created_at, url`,
    [row.week],
  );
  return { ...row, articles: articles.rows };
}
