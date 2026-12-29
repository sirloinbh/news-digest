import { z } from 'zod';

import type { Db } from '../../routes/shared.js';
import { clipText } from '../text.js';
import type { Adapter, Item } from '../types.js';

// Rising repositories in my stack from the GitHub search API (docs/sources.md: Use with conditions: modest use, a token
// when there is one, never a recruiter list). GitHub has no trending API, so "rising" is the gain in stars over about
// a week: each run stores today's star counts (`repo_stars`) and compares them with the ones from 6 to 14 days ago. A
// repository created in the last 14 days has no history yet, so all its stars count as gain. A repository with no
// baseline that is older shows nothing until it has one. Only the name, the description's first words and the link
// are kept.

/** The stack topics (docs/stack.md): TypeScript, React, Node and PostgreSQL. */
const TOPICS = ['typescript', 'react', 'nodejs', 'postgresql'] as const;
const NEW_DAYS = 14;
const PER_QUERY = 20;
const MIN_GAIN = 10;
const MAX_ITEMS = 30;

export type StarHistory = {
  /** Stars from the newest snapshot that is 6 to 14 days old, by full name. A name with none is missing. */
  baselines(names: string[]): Promise<Map<string, number>>;
  /** Stores today's counts (and drops snapshots older than 30 days). */
  record(counts: { name: string; stars: number }[]): Promise<void>;
};

export function createStarHistory(db: Db): StarHistory {
  return {
    async baselines(names) {
      if (names.length === 0) return new Map();
      const result = await db.query<{ full_name: string; stars: number }>(
        `SELECT DISTINCT ON (full_name) full_name, stars FROM repo_stars
          WHERE full_name = ANY($1::text[])
            AND day BETWEEN (now() AT TIME ZONE 'Asia/Seoul')::date - 14 AND (now() AT TIME ZONE 'Asia/Seoul')::date - 6
          ORDER BY full_name, day DESC`,
        [names],
      );
      return new Map(result.rows.map((row) => [row.full_name, Number(row.stars)]));
    },
    async record(counts) {
      if (counts.length > 0) {
        await db.query(
          `INSERT INTO repo_stars (full_name, stars)
           SELECT x.name, x.stars FROM jsonb_to_recordset($1::jsonb) AS x(name text, stars integer)
           ON CONFLICT (full_name, day) DO UPDATE SET stars = EXCLUDED.stars`,
          [JSON.stringify(counts)],
        );
      }
      await db.query(
        "DELETE FROM repo_stars WHERE day < (now() AT TIME ZONE 'Asia/Seoul')::date - 30",
      );
    },
  };
}

const repo = z.object({
  full_name: z.string(),
  html_url: z.string(),
  description: z.string().nullable().optional(),
  stargazers_count: z.number(),
  created_at: z.string().optional(),
  topics: z.array(z.string()).max(50).optional(),
  owner: z.object({ login: z.string().optional() }).optional(),
});
const answer = z.object({ items: z.array(repo).max(100) });

const isoDay = (date: Date) => date.toISOString().slice(0, 10);
const asDate = (value: string | null | undefined) => {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? date : null;
};

export function githubRising(options: {
  token?: string;
  history: StarHistory;
  now?: () => Date;
}): Adapter {
  const headers: Record<string, string> = {
    accept: 'application/vnd.github+json',
    'x-github-api-version': '2022-11-28',
    ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
  };
  return {
    id: 'github-rising',
    name: 'GitHub rising',
    cron: '50 5 * * *',
    recurring: true,
    async fetch(http) {
      const now = (options.now ?? (() => new Date()))();
      const since = isoDay(new Date(now.getTime() - NEW_DAYS * 86_400_000));
      const repos = new Map<string, z.infer<typeof repo>>();
      for (const topic of TOPICS) {
        // New repositories of the topic, and well-known ones that were pushed to lately (their gain comes from history).
        for (const q of [
          `topic:${topic} created:>${since}`,
          `topic:${topic} stars:>200 pushed:>${since}`,
        ]) {
          const url = `https://api.github.com/search/repositories?q=${encodeURIComponent(q)}&sort=stars&order=desc&per_page=${PER_QUERY}`;
          const response = await http.get(url, undefined, headers);
          for (const r of answer.parse(JSON.parse(response.body)).items) repos.set(r.full_name, r);
        }
      }
      const baselines = await options.history.baselines([...repos.keys()]);
      const sinceTime = new Date(`${since}T00:00:00Z`).getTime();
      const rising: { item: Item; gain: number }[] = [];
      for (const r of repos.values()) {
        const created = asDate(r.created_at);
        const baseline = baselines.get(r.full_name);
        const gain =
          baseline !== undefined
            ? r.stargazers_count - baseline
            : created && created.getTime() >= sinceTime
              ? r.stargazers_count
              : 0;
        if (gain < MIN_GAIN) continue;
        const about = clipText(r.description ?? '', 140);
        rising.push({
          gain,
          item: {
            url: r.html_url,
            title: about ? `${r.full_name}: ${about}` : r.full_name,
            author: r.owner?.login ?? null,
            // The news is that it rises now, not when its last commit was.
            publishedAt: now,
            score: gain,
            comments: null,
            tags: ['github', ...(r.topics ?? []).slice(0, 5)],
          },
        });
      }
      await options.history.record(
        [...repos.values()].map((r) => ({ name: r.full_name, stars: r.stargazers_count })),
      );
      rising.sort((a, b) => b.gain - a.gain);
      return {
        notModified: false,
        items: rising.slice(0, MAX_ITEMS).map((entry) => entry.item),
        etag: null,
        lastModified: null,
      };
    },
  };
}
