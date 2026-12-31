import { z } from 'zod';

import { readEach } from '../read-each.js';
import { clipText } from '../text.js';
import type { Adapter, Item } from '../types.js';

// The public dev.to (Forem) API, no key for reads (docs/sources.md: Use with conditions): the top articles of the
// last day, title and link only, every two hours. Each item links to dev.to.
const MAX_ITEMS = 30;
const ENDPOINT = `https://dev.to/api/articles?top=1&per_page=${MAX_ITEMS}`;

const article = z.object({
  title: z.string(),
  url: z.string(),
  published_timestamp: z.string().nullish(),
  public_reactions_count: z.number().nullish(),
  comments_count: z.number().nullish(),
  // The list endpoint sends the tags as an array of names.
  tag_list: z.union([z.array(z.string()), z.string()]).nullish(),
  user: z.object({ username: z.string().nullish() }).nullish(),
});
const articles = z.array(z.unknown()).max(200);

export const devTo: Adapter = {
  id: 'dev-to',
  name: 'DEV Community',
  cron: '40 */2 * * *',
  async fetch(http, conditional) {
    const response = await http.get(ENDPOINT, conditional);
    if (response.status === 304) return { notModified: true };
    const { rows, skipped } = readEach(article, articles.parse(JSON.parse(response.body)));
    const items: Item[] = [];
    for (const a of rows.slice(0, MAX_ITEMS)) {
      const title = clipText(a.title, 300);
      if (!title) continue;
      const published = a.published_timestamp ? new Date(a.published_timestamp) : null;
      const tags = (Array.isArray(a.tag_list) ? a.tag_list : (a.tag_list ?? '').split(',')).map(
        (tag) => clipText(tag, 40),
      );
      items.push({
        url: a.url,
        title,
        author: a.user?.username ?? null,
        publishedAt: published && !Number.isNaN(published.getTime()) ? published : null,
        score: a.public_reactions_count ?? null,
        comments: a.comments_count ?? null,
        tags: ['dev-to', ...tags.filter(Boolean)].slice(0, 8),
      });
    }
    const { etag, lastModified } = response;
    return { notModified: false, items, skipped, etag, lastModified };
  },
};
