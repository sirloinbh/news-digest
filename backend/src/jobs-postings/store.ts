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
 * `startedAt`) are closed only when the run was `complete` and searched one of the `keywords` that found them; a passed
 * deadline, or a `posted_at` before `openSince`, closes a posting either way.
 */
export async function savePostings(
  db: Db,
  sourceId: string,
  postings: Posting[],
  run: { startedAt: Date; complete: boolean; keywords?: string[]; openSince?: Date },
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
      found_by: p.foundBy ?? [],
    }));
    const result = await db.query<{ inserted: boolean }>(
      `INSERT INTO job_postings (source_id, external_id, url, title, company, location, experience,
                                 experience_min, experience_max, deadline, posted_at, tags, found_by)
       SELECT $1, x.external_id, x.url, x.title, x.company, x.location, x.experience,
              x.experience_min, x.experience_max, x.deadline, x.posted_at, x.tags, x.found_by
         FROM jsonb_to_recordset($2::jsonb) AS x(
           external_id text, url text, title text, company text, location text, experience text,
           experience_min integer, experience_max integer, deadline date, posted_at timestamptz, tags jsonb, found_by jsonb)
       ON CONFLICT (source_id, external_id) DO UPDATE
          SET url = EXCLUDED.url, title = EXCLUDED.title, company = EXCLUDED.company,
              location = EXCLUDED.location, experience = EXCLUDED.experience,
              experience_min = EXCLUDED.experience_min, experience_max = EXCLUDED.experience_max,
              deadline = EXCLUDED.deadline, tags = EXCLUDED.tags, found_by = EXCLUDED.found_by, last_seen_at = now(), closed_at = NULL
       RETURNING (xmax = 0) AS inserted`,
      [sourceId, JSON.stringify(rows)],
    );
    added = result.rows.filter((row) => row.inserted).length;
  }
  const closed = await db.query(
    `UPDATE job_postings SET closed_at = now()
      WHERE source_id = $1 AND closed_at IS NULL
        AND ((last_seen_at < $2 AND $3::boolean AND (found_by = '[]' OR found_by ?| $4::text[]))
             OR posted_at < $5::timestamptz
             OR deadline < (now() AT TIME ZONE 'Asia/Seoul')::date)`,
    [
      sourceId,
      run.startedAt.toISOString(),
      run.complete,
      run.keywords ?? [],
      run.openSince?.toISOString() ?? null,
    ],
  );
  return { added, closed: closed.rowCount ?? 0 };
}

/**
 * The owner's filters `f` on a posting `p`. They hide a posting and never change it, so a changed filter works at once
 * and can be undone. A posting that does not state its region or experience is shown: hiding it would hide a posting the
 * owner might want. A posting of a source that is read without keywords (`found_by` is empty) is never hidden.
 */
const FROM_FILTERED = `job_postings p JOIN job_filters f ON f.id
         AND (p.found_by = '[]' OR (
              p.found_by ?| ARRAY(SELECT jsonb_array_elements_text(f.keywords))
              AND (f.region IS NULL OR COALESCE(p.location, '') = '' OR strpos(p.location, f.region) > 0)
              AND (f.experience_years IS NULL
                   OR f.experience_years BETWEEN COALESCE(p.experience_min, 0) AND COALESCE(p.experience_max, 100))))`;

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
  matchScore: number | null;
  matchSkills: string[];
  /** The id of the application this posting became in dev-career-portfolio (#19), or null. */
  savedApplicationId: number | null;
};

export async function listPostings(
  db: Db,
  state: 'open' | 'closed',
  sort: 'new' | 'match' = 'new',
): Promise<PostingRow[]> {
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
    match_score: number | null;
    match_skills: string[];
    saved_application_id: number | null;
  }>(
    `SELECT p.id, s.name AS source, p.url, p.title, p.company, p.location, p.experience, p.deadline,
            p.first_seen_at, p.closed_at, p.tags, p.match_score, p.match_skills, p.saved_application_id,
            (p.first_seen_at > now() - interval '2 days') AS is_new
       FROM ${FROM_FILTERED}
       JOIN sources s ON s.id = p.source_id
      WHERE (p.closed_at IS NULL) = ($1 = 'open')
      ORDER BY CASE WHEN $2 = 'match' THEN p.match_score END DESC NULLS LAST,
               CASE WHEN $1 = 'open' THEN p.first_seen_at ELSE p.closed_at END DESC, p.id DESC
      LIMIT 200`,
    [state, sort],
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
    matchScore: row.match_score,
    matchSkills: row.match_skills,
    savedApplicationId: row.saved_application_id,
  }));
}

export type SavablePosting = {
  id: number;
  url: string;
  title: string;
  company: string;
  deadline: string | null;
  savedApplicationId: number | null;
};

export async function readPosting(db: Db, id: number): Promise<SavablePosting | null> {
  const result = await db.query<{
    id: number;
    url: string;
    title: string;
    company: string;
    deadline: string | null;
    saved_application_id: number | null;
  }>(
    'SELECT id, url, title, company, deadline, saved_application_id FROM job_postings WHERE id = $1',
    [id],
  );
  const row = result.rows[0];
  return row
    ? {
        id: row.id,
        url: row.url,
        title: row.title,
        company: row.company,
        deadline: row.deadline,
        savedApplicationId: row.saved_application_id,
      }
    : null;
}

export async function markSaved(db: Db, id: number, applicationId: number): Promise<void> {
  await db.query(
    'UPDATE job_postings SET saved_application_id = $2, saved_at = now() WHERE id = $1',
    [id, applicationId],
  );
}

export type OpenPosting = {
  id: number;
  title: string;
  tags: string[];
  experienceMin: number | null;
};

/** Every open posting, for the daily match run. */
export async function listOpenForMatching(db: Db): Promise<OpenPosting[]> {
  const result = await db.query<{
    id: number;
    title: string;
    tags: string[];
    experience_min: number | null;
  }>(
    'SELECT id, title, tags, experience_min FROM job_postings WHERE closed_at IS NULL ORDER BY id',
  );
  return result.rows.map((row) => ({
    id: row.id,
    title: row.title,
    tags: row.tags,
    experienceMin: row.experience_min,
  }));
}

export async function saveMatches(
  db: Db,
  matches: { id: number; score: number; skills: string[] }[],
): Promise<void> {
  if (matches.length === 0) return;
  await db.query(
    `UPDATE job_postings p SET match_score = x.score, match_skills = x.skills, matched_at = now()
       FROM jsonb_to_recordset($1::jsonb) AS x(id bigint, score integer, skills jsonb)
      WHERE p.id = x.id`,
    [JSON.stringify(matches)],
  );
}

export type HighMatch = { id: number; title: string; company: string; url: string; score: number };

/** Open postings inside the filters, seen in the last 3 days, with a high score and no delivered push yet. */
export async function listUnnotifiedHighMatches(db: Db, threshold: number): Promise<HighMatch[]> {
  const result = await db.query<HighMatch>(
    `SELECT p.id, p.title, p.company, p.url, p.match_score AS score FROM ${FROM_FILTERED}
      WHERE p.closed_at IS NULL AND p.notified_at IS NULL AND p.match_score >= $1
        AND p.first_seen_at > now() - interval '3 days'
      ORDER BY p.match_score DESC, p.id LIMIT 20`,
    [threshold],
  );
  return result.rows;
}

export async function markNotified(db: Db, ids: number[]): Promise<void> {
  if (ids.length === 0) return;
  await db.query('UPDATE job_postings SET notified_at = now() WHERE id = ANY($1::bigint[])', [ids]);
}
