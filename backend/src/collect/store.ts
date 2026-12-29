import type { Db } from '../routes/shared.js';
import { WINDOW_DAYS } from './stories.js';
import type { Conditional, Item } from './types.js';
import { urlKey } from './url.js';

/**
 * Stores the items once per source and normalized URL. An item this source already has only gets its score, comment
 * count and last-seen time refreshed, so running a fetch twice adds nothing; the same link from another source is a row
 * of its own (#113). Returns how many rows were new.
 *
 * With `recurring` a known item whose publish time has left the scored window also gets the new title and time, so its
 * story is ranked again. Inside the window it keeps them: an item reported every day would otherwise never age.
 */
export async function saveItems(
  db: Db,
  sourceId: string,
  items: Item[],
  options: { recurring?: boolean } = {},
): Promise<number> {
  const rows = [];
  const seen = new Set<string>();
  for (const item of items) {
    const key = urlKey(item.url);
    if (!key || seen.has(key)) continue; // a batch with the same link twice would make ON CONFLICT hit one row twice
    seen.add(key);
    rows.push({
      url: item.url,
      url_key: key,
      title: item.title,
      author: item.author,
      published_at: item.publishedAt?.toISOString() ?? null,
      score: item.score,
      comments: item.comments,
      tags: item.tags,
    });
  }
  if (rows.length === 0) return 0;
  const renew =
    '($3::boolean AND COALESCE(articles.published_at, articles.first_seen_at) < now() - make_interval(days => $4::int))';
  const result = await db.query<{ inserted: boolean }>(
    `INSERT INTO articles (source_id, url, url_key, title, author, published_at, score, comments, tags)
     SELECT $1, x.url, x.url_key, x.title, x.author, x.published_at, x.score, x.comments, x.tags
       FROM jsonb_to_recordset($2::jsonb) AS x(
         url text, url_key text, title text, author text, published_at timestamptz,
         score integer, comments integer, tags jsonb)
     ON CONFLICT (source_id, url_key) DO UPDATE
        SET score = COALESCE(EXCLUDED.score, articles.score),
            comments = COALESCE(EXCLUDED.comments, articles.comments),
            title = CASE WHEN ${renew} THEN EXCLUDED.title ELSE articles.title END,
            published_at = CASE WHEN ${renew} THEN EXCLUDED.published_at ELSE articles.published_at END,
            last_seen_at = now()
     RETURNING (xmax = 0) AS inserted`,
    [sourceId, JSON.stringify(rows), options.recurring ?? false, WINDOW_DAYS],
  );
  return result.rows.filter((row) => row.inserted).length;
}

export async function readConditional(db: Db, sourceId: string): Promise<Conditional> {
  const result = await db.query<{ etag: string | null; last_modified: string | null }>(
    'SELECT etag, last_modified FROM sources WHERE id = $1',
    [sourceId],
  );
  return {
    etag: result.rows[0]?.etag ?? null,
    lastModified: result.rows[0]?.last_modified ?? null,
  };
}

export async function recordSuccess(
  db: Db,
  source: { id: string; name: string },
  state: { itemCount: number } & Conditional,
) {
  await db.query(
    `INSERT INTO sources (id, name, etag, last_modified, last_fetched_at, last_item_count, last_error, last_error_at)
     VALUES ($1, $2, $3, $4, now(), $5, NULL, NULL)
     ON CONFLICT (id) DO UPDATE
        SET name = EXCLUDED.name, etag = EXCLUDED.etag, last_modified = EXCLUDED.last_modified,
            last_fetched_at = now(), last_item_count = EXCLUDED.last_item_count, last_error = NULL, last_error_at = NULL`,
    [source.id, source.name, state.etag, state.lastModified, state.itemCount],
  );
}

/** A 304 keeps the stored ETag and only moves the fetch time. */
export async function recordNotModified(db: Db, source: { id: string; name: string }) {
  await db.query(
    `INSERT INTO sources (id, name, last_fetched_at) VALUES ($1, $2, now())
     ON CONFLICT (id) DO UPDATE SET last_fetched_at = now(), last_error = NULL, last_error_at = NULL`,
    [source.id, source.name],
  );
}

export async function recordFailure(db: Db, source: { id: string; name: string }, message: string) {
  await db.query(
    `INSERT INTO sources (id, name, last_error, last_error_at) VALUES ($1, $2, $3, now())
     ON CONFLICT (id) DO UPDATE SET last_error = EXCLUDED.last_error, last_error_at = now()`,
    [source.id, source.name, message.slice(0, 200)],
  );
}
