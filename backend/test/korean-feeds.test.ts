import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ADAPTERS } from '../src/collect/index.js';
import { KOREAN_ADAPTERS, KOREAN_FEEDS } from '../src/collect/sources/korean-feeds.js';
import type { Http } from '../src/collect/types.js';

// GeekNews and the Korean tech blogs (#10). Every feed here is a made-up fixture: CI makes no network calls.

const none = { etag: null, lastModified: null };
const adapter = (id: string) => KOREAN_ADAPTERS.find((a) => a.id === id)!;
const serve = (body: string, extra: { status?: number; etag?: string } = {}): Http => ({
  get: () =>
    Promise.resolve({
      status: extra.status ?? 200,
      body,
      etag: extra.etag ?? null,
      lastModified: null,
    }),
});

const TOSS = `<?xml version="1.0"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/">
  <channel>
    <title>토스 기술 블로그</title>
    <item>
      <title>토스 프론트엔드 이야기</title>
      <link>https://toss.tech/article/frontend-1?utm_source=rss</link>
      <pubDate>Wed, 02 Dec 2026 09:00:00 GMT</pubDate>
      <description>짧은 소개</description>
      <content:encoded><![CDATA[<p>FULL BODY THAT MUST NOT BE KEPT</p>]]></content:encoded>
    </item>
    <item><title>No link</title></item>
  </channel>
</rss>`;

const GEEKNEWS = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>GeekNews</title>
  <entry>
    <title>Rust 2.0 릴리스</title>
    <link rel="alternate" href="https://news.hada.io/topic?id=1"/>
    <author><name>xguru</name></author>
    <published>2026-12-03T01:00:00+09:00</published>
    <summary>요약 일부</summary>
  </entry>
</feed>`;

test('a blog feed gives title, link, date and the source tags, and never the body', async () => {
  const result = await adapter('toss-tech').fetch(serve(TOSS, { etag: '"t"' }), none);
  assert.equal(result.notModified, false);
  if (result.notModified) return;
  assert.equal(result.etag, '"t"');
  assert.equal(result.items.length, 1);
  const [post] = result.items;
  assert.equal(post.title, '토스 프론트엔드 이야기');
  assert.equal(post.url, 'https://toss.tech/article/frontend-1');
  assert.equal(post.publishedAt?.toISOString(), '2026-12-02T09:00:00.000Z');
  assert.deepEqual(post.tags, ['toss', 'korean']);
  assert.ok(!JSON.stringify(post).includes('FULL BODY'));
});

test('GeekNews reads Atom entries with the author and has no points', async () => {
  const result = await adapter('geeknews').fetch(serve(GEEKNEWS), none);
  assert.equal(result.notModified, false);
  if (result.notModified) return;
  assert.equal(result.items[0].url, 'https://news.hada.io/topic?id=1');
  assert.equal(result.items[0].author, 'xguru');
  assert.equal(result.items[0].score, null);
  assert.deepEqual(result.items[0].tags, ['geeknews', 'korean']);
});

test('a 304 passes through and a page that is not a feed is an error', async () => {
  assert.deepEqual(
    await adapter('naver-d2').fetch(serve('', { status: 304 }), {
      etag: '"a"',
      lastModified: null,
    }),
    { notModified: true },
  );
  await assert.rejects(
    () => adapter('woowahan').fetch(serve('<html><body>nope</body></html>'), none),
    /Not an RSS or Atom feed/,
  );
});

test('the feed list is on, with unique ids and https endpoints', () => {
  const ids = ADAPTERS.map((a) => a.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const feed of KOREAN_FEEDS) {
    assert.ok(ids.includes(feed.id), feed.id);
    assert.match(feed.url, /^https:\/\//);
  }
  assert.deepEqual(
    KOREAN_FEEDS.map((f) => f.id),
    ['geeknews', 'toss-tech', 'naver-d2', 'woowahan', 'line-engineering'],
  );
});
