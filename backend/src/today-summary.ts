import { NON_DEV_SOURCES, topicSources } from './feed/topics.js';
import type { Db } from './routes/shared.js';

// The `today_summary` tool (project-standards#1312, docs/ai-tools.md there): one day's figures for the home screen and
// its daily report. It returns counts only, never a title.

export type TodayFigures = {
  stories: number;
  dev: number;
  security: number;
  economy: number;
  jobs: number;
};

const count = (n: number, one: string, many: string) =>
  `${n.toLocaleString('en-US')} new ${n === 1 ? one : many}`;

export function formatTodaySummary(date: string, f: TodayFigures) {
  const parts: string[] = [];
  if (f.stories) parts.push(count(f.stories, 'story', 'stories'));
  if (f.jobs) parts.push(count(f.jobs, 'job posting', 'job postings'));
  const items = [
    { label: 'Developer', n: f.dev },
    { label: 'Security', n: f.security },
    { label: 'Economy', n: f.economy },
    { label: 'Job postings', n: f.jobs },
  ];
  return {
    date,
    headline: parts.join(', ') || 'Nothing recorded today',
    items: items
      .filter(({ n }) => n > 0)
      .map(({ label, n }) => ({ label, value: n.toLocaleString('en-US') })),
    empty: parts.length === 0,
    path: '/briefing',
  };
}

/**
 * The stories published on a day (Asia/Seoul; found on it when the source gives no date) and the open job postings found
 * on it. Today when `date` is null. A story with sources of two topics counts in both, and once in the total.
 */
export async function todaySummary(db: Db, date: string | null) {
  const result = await db.query<TodayFigures & { date: string }>(
    `SELECT to_char(d.day, 'YYYY-MM-DD') AS date, c.*,
            (SELECT count(*)::int FROM job_postings p
              WHERE p.closed_at IS NULL AND p.first_seen_at >= d.day AT TIME ZONE 'Asia/Seoul'
                AND p.first_seen_at < (d.day + interval '1 day') AT TIME ZONE 'Asia/Seoul') AS jobs
       FROM (SELECT COALESCE($1::date, (now() AT TIME ZONE 'Asia/Seoul')::date)::timestamp AS day) d
      CROSS JOIN LATERAL (
        SELECT count(t.dev)::int AS stories,
               count(*) FILTER (WHERE t.dev)::int AS dev,
               count(*) FILTER (WHERE t.security)::int AS security,
               count(*) FILTER (WHERE t.economy)::int AS economy
          FROM stories s
         CROSS JOIN LATERAL (
           SELECT bool_or(a.source_id <> ALL($2::text[])) AS dev,
                  bool_or(a.source_id = ANY($3::text[])) AS security,
                  bool_or(a.source_id = ANY($4::text[])) AS economy
             FROM articles a WHERE a.story_id = s.id) t
         WHERE COALESCE(s.published_at, s.first_seen_at) >= d.day AT TIME ZONE 'Asia/Seoul'
           AND COALESCE(s.published_at, s.first_seen_at) < (d.day + interval '1 day') AT TIME ZONE 'Asia/Seoul') c`,
    [date, [...NON_DEV_SOURCES], [...topicSources('security')], [...topicSources('economy')]],
  );
  const { date: day, ...figures } = result.rows[0];
  return formatTodaySummary(day, figures);
}
