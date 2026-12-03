import type { Db } from '../routes/shared.js';
import type { Filters, Posting } from './types.js';

export async function readFilters(db: Db): Promise<Filters> {
  const result = await db.query<{
    keywords: string[];
    region: string | null;
    experience_years: number | null;
  }>('SELECT keywords, region, experience_years FROM job_filters WHERE id');
  const row = result.rows[0];
  return {
    keywords: row?.keywords ?? [],
    region: row?.region ?? null,
    experienceYears: row?.experience_years ?? null,
  };
}

export async function saveFilters(db: Db, filters: Filters): Promise<Filters> {
  await db.query(
    `INSERT INTO job_filters (id, keywords, region, experience_years) VALUES (TRUE, $1, $2, $3)
     ON CONFLICT (id) DO UPDATE
        SET keywords = EXCLUDED.keywords, region = EXCLUDED.region,
            experience_years = EXCLUDED.experience_years, updated_at = now()`,
    [JSON.stringify(filters.keywords), filters.region, filters.experienceYears],
  );
  return readFilters(db);
}

/**
 * Stores the postings of one source and closes the ones that are gone. A posting is new on its first insert; one that
 * comes back after being closed is opened again. Postings not returned in this run (and not refreshed since
 * `startedAt`) are closed only when the run was `complete`; a passed deadline closes a posting either way.
 */
export async function savePostings(
  db: Db,
  sourceId: string,
  postings: Posting[],
  run: { startedAt: Date; complete: boolean },
): Promise<{ added: number; closed: number }> {
  let added = 0;
  if (postings.length > 0) {
    const rows = postings.map((p) => ({
      external_id: p.externalId,
      url: p.url,
      title: p.title,
      company: p.company,
      location: p.location,
      experience: p.experience,
      experience_min: p.experienceMin,
      experience_max: p.experienceMax,
      deadline: p.deadline,
      posted_at: p.postedAt?.toISOString() ?? null,
      tags: p.tags ?? [],
    }));
    const result = await db.query<{ inserted: boolean }>(
      `INSERT INTO job_postings (source_id, external_id, url, title, company, location, experience,
                                 experience_min, experience_max, deadline, posted_at, tags)
       SELECT $1, x.external_id, x.url, x.title, x.company, x.location, x.experience,
              x.experience_min, x.experience_max, x.deadline, x.posted_at, x.tags
         FROM jsonb_to_recordset($2::jsonb) AS x(
           external_id text, url text, title text, company text, location text, experience text,
           experience_min integer, experience_max integer, deadline date, posted_at timestamptz, tags jsonb)
       ON CONFLICT (source_id, external_id) DO UPDATE
          SET url = EXCLUDED.url, title = EXCLUDED.title, company = EXCLUDED.company,
              location = EXCLUDED.location, experience = EXCLUDED.experience,
              experience_min = EXCLUDED.experience_min, experience_max = EXCLUDED.experience_max,
              deadline = EXCLUDED.deadline, tags = EXCLUDED.tags, last_seen_at = now(), closed_at = NULL
       RETURNING (xmax = 0) AS inserted`,
      [sourceId, JSON.stringify(rows)],
    );
    added = result.rows.filter((row) => row.inserted).length;
  }
  const closed = await db.query(
    `UPDATE job_postings SET closed_at = now()
      WHERE source_id = $1 AND closed_at IS NULL
        AND ((last_seen_at < $2 AND $3::boolean)
             OR deadline < (now() AT TIME ZONE 'Asia/Seoul')::date)`,
    [sourceId, run.startedAt.toISOString(), run.complete],
  );
  return { added, closed: closed.rowCount ?? 0 };
}

export type PostingRow = {
  id: number;
  source: string;
  url: string;
  title: string;
  company: string;
  location: string | null;
  experience: string | null;
  deadline: string | null;
  firstSeenAt: string;
  closedAt: string | null;
  isNew: boolean;
  tags: string[];
};

export async function listPostings(db: Db, state: 'open' | 'closed'): Promise<PostingRow[]> {
  const result = await db.query<{
    id: number;
    source: string;
    url: string;
    title: string;
    company: string;
    location: string | null;
    experience: string | null;
    deadline: string | null;
    first_seen_at: Date;
    closed_at: Date | null;
    is_new: boolean;
    tags: string[];
  }>(
    `SELECT p.id, s.name AS source, p.url, p.title, p.company, p.location, p.experience, p.deadline,
            p.first_seen_at, p.closed_at, p.tags, (p.first_seen_at > now() - interval '2 days') AS is_new
       FROM job_postings p JOIN sources s ON s.id = p.source_id
      WHERE (p.closed_at IS NULL) = ($1 = 'open')
      ORDER BY CASE WHEN $1 = 'open' THEN p.first_seen_at ELSE p.closed_at END DESC, p.id DESC
      LIMIT 200`,
    [state],
  );
  return result.rows.map((row) => ({
    id: row.id,
    source: row.source,
    url: row.url,
    title: row.title,
    company: row.company,
    location: row.location,
    experience: row.experience,
    deadline: row.deadline,
    firstSeenAt: row.first_seen_at.toISOString(),
    closedAt: row.closed_at?.toISOString() ?? null,
    isNew: row.is_new,
    tags: row.tags,
  }));
}
