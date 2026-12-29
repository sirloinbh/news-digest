import { z } from 'zod';

import { clipText } from '../text.js';
import type { Adapter, Http, Item } from '../types.js';

// Official Firebase API, no key, no documented rate limit (docs/sources.md: poll modestly). Title and link only.
const BASE = 'https://hacker-news.firebaseio.com/v0';
const TOP = 30;
const PARALLEL = 5;

const ids = z.array(z.number().int());
const story = z.object({
  id: z.number().int(),
  type: z.string(),
  title: z.string().optional(),
  url: z.string().optional(),
  by: z.string().optional(),
  time: z.number().optional(),
  score: z.number().optional(),
  descendants: z.number().optional(),
  dead: z.boolean().optional(),
  deleted: z.boolean().optional(),
});

async function readStory(http: Http, id: number): Promise<Item | null> {
  const response = await http.get(`${BASE}/item/${id}.json`);
  const parsed = story.safeParse(JSON.parse(response.body));
  if (!parsed.success) return null;
  const s = parsed.data;
  if (s.type !== 'story' || s.dead || s.deleted || !s.title) return null;
  const title = clipText(s.title, 300);
  if (!title) return null;
  return {
    // A text post ("Ask HN") has no url: link to its discussion page.
    url: s.url ?? `https://news.ycombinator.com/item?id=${s.id}`,
    title,
    author: s.by ?? null,
    publishedAt: s.time ? new Date(s.time * 1000) : null,
    score: s.score ?? null,
    comments: s.descendants ?? null,
    tags: ['hacker-news'],
  };
}

export const hackerNews: Adapter = {
  id: 'hacker-news',
  name: 'Hacker News',
  cron: '*/15 * * * *',
  async fetch(http) {
    const top = ids
      .parse(JSON.parse((await http.get(`${BASE}/topstories.json`)).body))
      .slice(0, TOP);
    const items: Item[] = [];
    for (let start = 0; start < top.length; start += PARALLEL) {
      const batch = await Promise.all(
        top.slice(start, start + PARALLEL).map((id) => readStory(http, id)),
      );
      for (const item of batch) if (item) items.push(item);
    }
    return { notModified: false, items, etag: null, lastModified: null };
  },
};
