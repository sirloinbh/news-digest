import { parseFeed } from '../rss.js';
import type { Adapter } from '../types.js';

// GeekNews and the Korean company tech blogs, from their RSS or Atom feeds. Every row in docs/sources.md says Use with
// conditions: title, link, author, date and category only (`parseFeed` never keeps a body, so Toss's and Woowahan's
// `content:encoded` is dropped), our User-Agent, ETag and If-Modified-Since. GeekNews' feed has no points, so its
// items rank by freshness and by being carried by other sources.

type Feed = { id: string; name: string; url: string; cron: string; tags: string[] };

/** The feed list. Add a blog here after its row in docs/sources.md says Use or Use with conditions. */
export const KOREAN_FEEDS: readonly Feed[] = [
  {
    id: 'geeknews',
    name: 'GeekNews',
    url: 'https://news.hada.io/rss/news',
    cron: '5 * * * *',
    tags: ['geeknews', 'korean'],
  },
  {
    id: 'toss-tech',
    name: 'Toss Tech',
    url: 'https://toss.tech/rss.xml',
    cron: '15 */3 * * *',
    tags: ['toss', 'korean'],
  },
  {
    id: 'naver-d2',
    name: 'Naver D2',
    url: 'https://d2.naver.com/d2.atom',
    cron: '25 */3 * * *',
    tags: ['naver', 'korean'],
  },
  {
    id: 'woowahan',
    name: 'Woowahan Tech',
    url: 'https://techblog.woowahan.com/feed/',
    cron: '35 */3 * * *',
    tags: ['woowahan', 'korean'],
  },
  {
    id: 'line-engineering',
    name: 'LINE Engineering',
    url: 'https://techblog.lycorp.co.jp/ko/feed/index.xml',
    cron: '45 */3 * * *',
    tags: ['line', 'korean'],
  },
];

function feedAdapter(feed: Feed): Adapter {
  return {
    id: feed.id,
    name: feed.name,
    cron: feed.cron,
    async fetch(http, conditional) {
      const response = await http.get(feed.url, conditional);
      if (response.status === 304) return { notModified: true };
      return {
        notModified: false,
        items: parseFeed(response.body, feed.tags),
        etag: response.etag,
        lastModified: response.lastModified,
      };
    },
  };
}

export const KOREAN_ADAPTERS: readonly Adapter[] = KOREAN_FEEDS.map(feedAdapter);
