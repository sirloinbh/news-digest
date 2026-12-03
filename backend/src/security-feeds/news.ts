import { parseFeed } from '../collect/rss.js';
import type { Adapter } from '../collect/types.js';

// Security news RSS, stored as articles like every other feed (docs/sources.md: title, link and a short excerpt only,
// link back). The tag `security` is what the Security tab reads.
function newsFeed(id: string, name: string, url: string, cron: string, tags: string[]): Adapter {
  return {
    id,
    name,
    cron,
    async fetch(http, conditional) {
      const response = await http.get(url, conditional);
      if (response.status === 304) return { notModified: true };
      return {
        notModified: false,
        items: parseFeed(response.body, ['security', ...tags]),
        etag: response.etag,
        lastModified: response.lastModified,
      };
    },
  };
}

export const theHackerNews = newsFeed(
  'the-hacker-news',
  'The Hacker News',
  'https://feeds.feedburner.com/TheHackersNews',
  '25 */2 * * *',
  ['the-hacker-news'],
);

export const bleepingComputer = newsFeed(
  'bleepingcomputer',
  'BleepingComputer',
  'https://www.bleepingcomputer.com/feed/',
  '45 */2 * * *',
  ['bleepingcomputer'],
);

/** The source ids whose articles the Security tab shows as news. The CISA list (`cisa-kev`) is already tagged. */
export const SECURITY_NEWS_SOURCES = ['the-hacker-news', 'bleepingcomputer', 'cisa-kev'] as const;
