import { z } from 'zod';

import { readEach } from '../read-each.js';
import { clipText } from '../text.js';
import type { Adapter, Item } from '../types.js';

// Lobsters' hottest page as JSON. It has no documented API terms, so this is best effort (docs/sources.md: Use with
// conditions): poll once an hour with our User-Agent, keep the title and link only. A text post has no url (the site
// sends null), so it links to its discussion page.
const MAX_ITEMS = 25;

const post = z.object({
  title: z.string(),
  url: z.string().nullish(),
  comments_url: z.string().nullish(),
  created_at: z.string().nullish(),
  score: z.number().nullish(),
  comment_count: z.number().nullish(),
  tags: z.array(z.string()).max(20).nullish(),
  submitter_user: z.union([z.string(), z.object({ username: z.string().nullish() })]).nullish(),
});
const posts = z.array(z.unknown()).max(200);

export const lobsters: Adapter = {
  id: 'lobsters',
  name: 'Lobsters',
  cron: '20 * * * *',
  async fetch(http, conditional) {
    const response = await http.get('https://lobste.rs/hottest.json', conditional);
    if (response.status === 304) return { notModified: true };
    const { rows, skipped } = readEach(post, posts.parse(JSON.parse(response.body)));
    const items: Item[] = [];
    for (const p of rows.slice(0, MAX_ITEMS)) {
      const url = p.url || p.comments_url;
      const title = clipText(p.title, 300);
      if (!url || !title) continue;
      const author =
        typeof p.submitter_user === 'string' ? p.submitter_user : p.submitter_user?.username;
      const published = p.created_at ? new Date(p.created_at) : null;
      items.push({
        url,
        title,
        author: author ? clipText(author, 80) : null,
        publishedAt: published && !Number.isNaN(published.getTime()) ? published : null,
        score: p.score ?? null,
        comments: p.comment_count ?? null,
        tags: ['lobsters', ...(p.tags ?? []).map((tag) => clipText(tag, 40))].slice(0, 8),
      });
    }
    const { etag, lastModified } = response;
    return { notModified: false, items, skipped, etag, lastModified };
  },
};
