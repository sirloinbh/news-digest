import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ADAPTERS } from '../src/collect/index.js';
import { devTo } from '../src/collect/sources/dev-to.js';
import { lobsters } from '../src/collect/sources/lobsters.js';
import type { Http, HttpResponse } from '../src/collect/types.js';

// The Lobsters and dev.to adapters (#9). Every answer here is a made-up fixture: CI makes no network calls.

const none = { etag: null, lastModified: null };
const answer = (body: unknown, extra: Partial<HttpResponse> = {}): Http => ({
  get: () =>
    Promise.resolve({
      status: 200,
      body: JSON.stringify(body),
      etag: null,
      lastModified: null,
      ...extra,
    }),
});

test('the Lobsters adapter reads the hottest posts and links a text post to its discussion', async () => {
  const result = await lobsters.fetch(
    answer(
      [
        {
          title: 'A linked post',
          url: 'https://a.example/post',
          comments_url: 'https://lobste.rs/s/abc',
          created_at: '2026-12-03T01:00:00.000-06:00',
          score: 42,
          comment_count: 7,
          tags: ['rust', 'web'],
          submitter_user: 'alice',
        },
        { title: 'A text post', url: '', comments_url: 'https://lobste.rs/s/def', score: 5 },
        { title: 'No link at all' },
        { title: '  ', url: 'https://a.example/blank' },
      ],
      { etag: '"x"' },
    ),
    none,
  );
  assert.equal(result.notModified, false);
  if (result.notModified) return;
  assert.equal(result.etag, '"x"');
  assert.deepEqual(
    result.items.map((i) => i.url),
    ['https://a.example/post', 'https://lobste.rs/s/def'],
  );
  const [first, second] = result.items;
  assert.equal(first.score, 42);
  assert.equal(first.comments, 7);
  assert.equal(first.author, 'alice');
  assert.deepEqual(first.tags, ['lobsters', 'rust', 'web']);
  assert.equal(first.publishedAt?.toISOString(), '2026-12-03T07:00:00.000Z');
  assert.equal(second.publishedAt, null);
  assert.equal(second.score, 5);
});

test('one malformed story drops only itself, and an answer without a usable story fails (#210)', async () => {
  // The shape of a text post on the live site: `url` is null.
  const text = {
    title: 'London meetup',
    url: null,
    comments_url: 'https://lobste.rs/s/ghi/london_meetup',
    submitter_user: 'carol',
  };
  const good = { title: 'Good', url: 'https://a.example/good' };
  const posts = await lobsters.fetch(answer([{ title: 7 }, text, good]), none);
  assert.ok(!posts.notModified);
  assert.deepEqual(
    posts.items.map((i) => i.url),
    ['https://lobste.rs/s/ghi/london_meetup', 'https://a.example/good'],
  );
  assert.equal(posts.skipped, 1);
  const articles = await devTo.fetch(answer([{ ...good, user: null }, { title: 'No url' }]), none);
  assert.ok(!articles.notModified);
  assert.equal(articles.items.length, 1);
  assert.equal(articles.skipped, 1);
  for (const adapter of [lobsters, devTo]) {
    await assert.rejects(adapter.fetch(answer([{ title: 7 }, 'x']), none));
    const empty = await adapter.fetch(answer([]), none);
    assert.ok(!empty.notModified && empty.items.length === 0);
  }
});

test('the Lobsters adapter accepts a submitter object and passes a 304 through', async () => {
  const object = await lobsters.fetch(
    answer([{ title: 'T', url: 'https://a.example/t', submitter_user: { username: 'bob' } }]),
    none,
  );
  assert.equal(object.notModified === false && object.items[0].author, 'bob');
  const unchanged = await lobsters.fetch(answer('', { status: 304 }), {
    etag: '"x"',
    lastModified: null,
  });
  assert.deepEqual(unchanged, { notModified: true });
});

test('the dev.to adapter reads the top articles with reactions as the score', async () => {
  const seen: string[] = [];
  const http: Http = {
    get: (url) => {
      seen.push(url);
      return answer([
        {
          title: 'Learn Rust',
          url: 'https://dev.to/alice/learn-rust-1',
          published_timestamp: '2026-12-03T00:00:00Z',
          public_reactions_count: 120,
          comments_count: 9,
          tag_list: ['rust', 'beginners'],
          user: { username: 'alice' },
        },
        {
          title: 'Old style tags',
          url: 'https://dev.to/bob/old-2',
          tag_list: 'css, html',
        },
      ]).get(url);
    },
  };
  const result = await devTo.fetch(http, none);
  assert.match(seen[0], /^https:\/\/dev\.to\/api\/articles\?top=1&per_page=30$/);
  assert.equal(result.notModified, false);
  if (result.notModified) return;
  assert.equal(result.items.length, 2);
  assert.equal(result.items[0].score, 120);
  assert.equal(result.items[0].comments, 9);
  assert.equal(result.items[0].author, 'alice');
  assert.deepEqual(result.items[0].tags, ['dev-to', 'rust', 'beginners']);
  assert.deepEqual(result.items[1].tags, ['dev-to', 'css', 'html']);
});

test('the dev.to adapter refuses an answer that is not a list of articles', async () => {
  await assert.rejects(() => devTo.fetch(answer({ error: 'rate limited' }), none));
});

test('the three developer community sources are on, each with its own id', () => {
  const ids = ADAPTERS.map((adapter) => adapter.id);
  for (const id of ['hacker-news', 'lobsters', 'dev-to']) assert.ok(ids.includes(id), id);
  assert.equal(new Set(ids).size, ids.length);
});
