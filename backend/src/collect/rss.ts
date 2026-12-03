import { XMLParser } from 'fast-xml-parser';

import type { Item } from './types.js';
import { cleanUrl } from './url.js';

const MAX_TITLE = 300;
const MAX_ITEMS = 100;

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  textNodeName: '#text',
  isArray: (name) => ['item', 'entry', 'category', 'link'].includes(name),
});

type Node = Record<string, unknown>;

function text(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return String(value);
  if (value && typeof value === 'object') return text((value as Node)['#text']);
  return '';
}

function plain(value: unknown, max: number): string {
  return text(value)
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

function date(value: unknown): Date | null {
  const raw = text(value).trim();
  if (!raw) return null;
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/** An Atom entry has several <link>; the one with rel="alternate" (or no rel) is the article. */
function atomLink(links: unknown): string {
  const list = Array.isArray(links) ? (links as unknown[]) : [links];
  for (const link of list) {
    if (typeof link === 'string') return link;
    const node = (link ?? {}) as Node;
    const rel = node['@_rel'];
    if (typeof node['@_href'] === 'string' && (rel === undefined || rel === 'alternate'))
      return node['@_href'];
  }
  return '';
}

function tagsOf(categories: unknown, extra: string[]): string[] {
  const names = (Array.isArray(categories) ? (categories as unknown[]) : [])
    .map((category) => plain((category as Node)?.['@_term'] ?? category, 40).toLowerCase())
    .filter(Boolean);
  return [...new Set([...extra, ...names])].slice(0, 8);
}

/**
 * Items of an RSS 2.0 or Atom feed. Only the title, the link, the author, the date and the categories are read:
 * the body (`content:encoded`, `<content>`) is never kept (docs/sources.md). An entry without a usable http(s)
 * link or a title is skipped. Throws when the text is not a feed at all.
 */
export function parseFeed(xml: string, tags: string[] = []): Item[] {
  const doc = parser.parse(xml) as Node;
  const channel = (doc.rss as Node | undefined)?.channel as Node | undefined;
  const feed = doc.feed as Node | undefined;
  if (!channel && !feed) throw new Error('Not an RSS or Atom feed');
  const entries = ((channel?.item ?? feed?.entry ?? []) as Node[]).slice(0, MAX_ITEMS);
  const items: Item[] = [];
  for (const entry of entries) {
    const rawLink = channel
      ? text(Array.isArray(entry.link) ? entry.link[0] : entry.link)
      : atomLink(entry.link);
    const url = cleanUrl(rawLink);
    const title = plain(entry.title, MAX_TITLE);
    if (!url || !title) continue;
    // Atom: <author><name>…</name></author>; RSS: <dc:creator> or a plain <author>.
    const who = entry['dc:creator'] ?? entry.author;
    const author = plain(who && typeof who === 'object' && 'name' in who ? who.name : who, 80);
    items.push({
      url,
      title,
      author: author || null,
      publishedAt: date(entry.pubDate ?? entry.published ?? entry.updated),
      score: null,
      comments: null,
      tags: tagsOf(entry.category, tags),
    });
  }
  return items;
}
