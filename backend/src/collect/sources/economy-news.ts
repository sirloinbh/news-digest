import { z } from 'zod';

import { parseFeed } from '../rss.js';
import type { Adapter, Item } from '../types.js';
import { DART_SOURCE_ID } from './dart.js';

// Korean market news (#28): Hankyung and Maeil RSS (title and link only, docs/sources.md) and the Naver News search
// API. Decided on #27: this app collects its own economy news; mock-trading keeps its own copy.
//
// Naver's terms (revised 2026-10-07) shape the Naver adapter: results are shown unmodified and linked to the original
// article, nothing older than 21 days stays on a server (we keep 14), and results are never fed to an AI. The last rule
// is why `AI_BLOCKED_SOURCES` exists: the summary job and the shared-ai tools skip every story that has a Naver article.

const NAVER_SOURCE_ID = 'naver-news';

/** Sources whose items must never reach shared-ai (summaries, tools). */
export const AI_BLOCKED_SOURCES: readonly string[] = [NAVER_SOURCE_ID];

/** NAVER API HUB (Naver Cloud Platform): the Naver Developers search API moved here (#103). */
const NAVER_ENDPOINT = 'https://naverapihub.apigw.ntruss.com/search/v1/news';
const NAVER_RETENTION_DAYS = 14;
const NAVER_DISPLAY = 30;
const MAX_TITLE = 300;

/** The market topics searched each run. */
export const MARKET_KEYWORDS = ['경제', '증시', '금리', '환율', '반도체'] as const;

type Feed = { id: string; name: string; url: string; cron: string };

/** Category feeds. Add one only after its row in docs/sources.md says Use or Use with conditions. */
const ECONOMY_FEED_LIST: readonly Feed[] = [
  {
    id: 'hankyung-economy',
    name: 'Hankyung Economy',
    url: 'https://www.hankyung.com/feed/economy',
    cron: '10 * * * *',
  },
  {
    id: 'hankyung-finance',
    name: 'Hankyung Stocks',
    url: 'https://www.hankyung.com/feed/finance',
    cron: '12 * * * *',
  },
  {
    id: 'maeil-economy',
    name: 'Maeil Economy',
    url: 'https://www.mk.co.kr/rss/30100041/',
    cron: '14 * * * *',
  },
  {
    id: 'maeil-stock',
    name: 'Maeil Stocks',
    url: 'https://www.mk.co.kr/rss/50200011/',
    cron: '16 * * * *',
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
        items: parseFeed(response.body, ['economy']),
        etag: response.etag,
        lastModified: response.lastModified,
      };
    },
  };
}

export const ECONOMY_FEEDS: readonly Adapter[] = ECONOMY_FEED_LIST.map(feedAdapter);

const ENTITIES: Record<string, string> = {
  '&quot;': '"',
  '&apos;': "'",
  '&#39;': "'",
  '&lt;': '<',
  '&gt;': '>',
  '&nbsp;': ' ',
  '&amp;': '&',
};

/** Naver wraps the query words in <b> and escapes the rest: remove the tags first, then decode once. */
export function plainTitle(text: string): string {
  let plain = text;
  // Repeated until nothing changes, so "<<b>script>" cannot leave a tag behind after one pass.
  for (let previous = ''; previous !== plain;) {
    previous = plain;
    plain = plain.replace(/<[^>]*>/g, '');
  }
  return plain
    .replace(/&(?:quot|apos|#39|lt|gt|nbsp|amp);/g, (entity) => ENTITIES[entity] ?? entity)
    .replace(/\s+/g, ' ')
    .trim();
}

const answer = z.object({
  items: z
    .array(
      z.object({
        title: z.string(),
        originallink: z.string().optional(),
        link: z.string().optional(),
        pubDate: z.string().optional(),
      }),
    )
    .max(100),
});

const httpUrl = (value: string | undefined): string | null => {
  if (!value) return null;
  try {
    const url = new URL(value.trim());
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : null;
  } catch {
    return null;
  }
};

/**
 * The Naver News search API (NAVER API HUB), one request per keyword, newest first. Only the title, the link to the original article
 * and the date are kept (the description is dropped). The keys go in headers and never into an error or a log.
 */
export function naverNews(keys: { clientId: string; clientSecret: string }): Adapter {
  return {
    id: NAVER_SOURCE_ID,
    name: 'Naver News search',
    cron: '40 */2 * * *',
    retentionDays: NAVER_RETENTION_DAYS,
    async fetch(http) {
      const headers = {
        'X-NCP-APIGW-API-KEY-ID': keys.clientId,
        'X-NCP-APIGW-API-KEY': keys.clientSecret,
      };
      const items = new Map<string, Item>();
      for (const keyword of MARKET_KEYWORDS) {
        const query = new URLSearchParams({
          query: keyword,
          display: String(NAVER_DISPLAY),
          sort: 'date',
          format: 'json',
        });
        const response = await http.get(`${NAVER_ENDPOINT}?${query}`, undefined, headers);
        for (const raw of answer.parse(JSON.parse(response.body)).items) {
          const url = httpUrl(raw.originallink) ?? httpUrl(raw.link);
          const title = plainTitle(raw.title).slice(0, MAX_TITLE);
          if (!url || !title || items.has(url)) continue;
          const published = raw.pubDate ? new Date(raw.pubDate) : null;
          items.set(url, {
            url,
            title,
            author: null,
            publishedAt: published && !Number.isNaN(published.getTime()) ? published : null,
            score: null,
            comments: null,
            tags: ['economy', 'naver', keyword],
          });
        }
      }
      return { notModified: false, items: [...items.values()], etag: null, lastModified: null };
    },
  };
}

/** The source ids the Economy tab reads: the feeds and, when their keys are set, Naver and the DART disclosures. */
export const ECONOMY_SOURCES: readonly string[] = [
  ...ECONOMY_FEED_LIST.map((feed) => feed.id),
  NAVER_SOURCE_ID,
  DART_SOURCE_ID,
];
