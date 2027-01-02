import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';

import { Pool } from 'pg';

import { summarizeTop } from '../src/ai/summaries.js';
import { buildStories, hotScore, type Ranked, titleSimilarity } from '../src/collect/rank.js';
import { saveItems } from '../src/collect/store.js';
import { refreshStories, topStories } from '../src/collect/stories.js';
import { listFeed, setStoryState } from '../src/feed/store.js';

// Ranking and story grouping (#4). The day below is made up: fixed articles, fixed clock.

const NOW = new Date('2026-12-03T12:00:00Z');
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000);
let nextId = 1;
const article = (over: Partial<Ranked> & Pick<Ranked, 'sourceId' | 'title' | 'url'>): Ranked => ({
  id: nextId++,
  score: null,
  comments: null,
  publishedAt: hoursAgo(1),
  firstSeenAt: hoursAgo(1),
  ...over,
});

test('points from different sources are normalized, so 300 on Hacker News equals 100 elsewhere', () => {
  const hn = article({
    sourceId: 'hacker-news',
    title: 'a',
    url: 'https://a.example/1',
    score: 300,
  });
  const other = article({
    sourceId: 'other-source',
    title: 'a',
    url: 'https://a.example/2',
    score: 100,
  });
  assert.equal(hotScore(hn, NOW).toFixed(4), hotScore(other, NOW).toFixed(4));
  const small = article({
    sourceId: 'hacker-news',
    title: 'a',
    url: 'https://a.example/3',
    score: 30,
  });
  assert.ok(hotScore(small, NOW) < hotScore(hn, NOW));
});

test('the score halves every 12 hours, and an unscored item still gets a base score', () => {
  const fresh = article({
    sourceId: 'x',
    title: 'a',
    url: 'https://a.example/1',
    score: 50,
    publishedAt: NOW,
  });
  const old = { ...fresh, publishedAt: hoursAgo(12) };
  assert.ok(Math.abs(hotScore(old, NOW) - hotScore(fresh, NOW) / 2) < 1e-9);
  const feed = article({
    sourceId: 'kakao-tech',
    title: 'a',
    url: 'https://a.example/2',
    publishedAt: NOW,
  });
  assert.equal(hotScore(feed, NOW), 0.3);
});

test('title similarity ignores case and punctuation and needs at least three words', () => {
  assert.equal(
    titleSimilarity('Rust 2.0 released: what changed?', 'rust 2.0 Released - What Changed'),
    1,
  );
  assert.ok(titleSimilarity('Rust 2.0 released', 'Python 4 released') < 0.75);
  assert.equal(titleSimilarity('Hello world', 'Hello world'), 0);
});

test('the same link or the same headline from two sources becomes one story with a source bonus', () => {
  const a = article({
    sourceId: 'hacker-news',
    title: 'Postgres 19 is out with faster vacuum',
    url: 'https://pg.example/19?utm_source=hn',
    score: 100,
  });
  const b = article({
    sourceId: 'lobsters',
    title: 'Something else entirely about vacuum',
    url: 'http://www.pg.example/19/',
    score: 20,
  });
  const c = article({
    sourceId: 'dev-to',
    title: 'Postgres 19 is out with faster vacuum!',
    url: 'https://dev.example/pg19',
    score: 10,
  });
  const lone = article({
    sourceId: 'dev-to',
    title: 'Unrelated post about tea',
    url: 'https://tea.example/1',
    score: 100,
  });
  const stories = buildStories([a, b, c, lone], NOW);
  assert.equal(stories.length, 2);
  assert.equal(stories[0].articles.length, 3);
  assert.equal(stories[0].lead.id, a.id);
  assert.equal(stories[0].sourceCount, 3);
  assert.ok(stories[0].hotScore > hotScore(a, NOW));
  assert.equal(stories[1].articles.length, 1);
});

test('a Naver article never leads a story that has another source, but its points still count', () => {
  const naver = article({
    sourceId: 'naver-news',
    title: 'Base rate held (Naver copy)',
    url: 'https://e.example/rate',
    publishedAt: hoursAgo(1),
  });
  const maeil = article({
    sourceId: 'maeil-economy',
    title: 'Base rate held',
    url: 'https://e.example/rate',
    publishedAt: hoursAgo(2),
  });
  const [story] = buildStories([naver, maeil], NOW);
  assert.equal(story.lead.id, maeil.id);
  assert.equal(story.hotScore, hotScore(naver, NOW) * 1.25);
  assert.equal(buildStories([naver], NOW)[0].lead.id, naver.id);
  // Yonhap may not go to an AI, and it stays longer than Naver: it leads before Naver and after Maeil (#212).
  const yonhap = article({
    ...naver,
    sourceId: 'yonhap-economy',
    title: 'Base rate held (Yonhap)',
  });
  assert.equal(buildStories([naver, yonhap], NOW)[0].lead.id, yonhap.id);
  assert.equal(buildStories([naver, yonhap, maeil], NOW)[0].lead.id, maeil.id);
});

test('a repeated headline weeks apart stays two stories', () => {
  const a = article({
    sourceId: 'x',
    title: 'Weekly roundup of the best links',
    url: 'https://r.example/1',
    publishedAt: hoursAgo(1),
  });
  const b = article({
    sourceId: 'x',
    title: 'Weekly roundup of the best links',
    url: 'https://r.example/2',
    publishedAt: hoursAgo(24 * 14),
  });
  assert.equal(buildStories([a, b], NOW).length, 2);
});

test('two CISA entries with the same name and different CVE ids stay two stories', () => {
  const name = 'Example Router Improper Input Validation Vulnerability';
  const kev = (id: string, h: number) =>
    article({
      sourceId: 'cisa-kev',
      title: `${id}: ${name}`,
      url: `https://nvd.example/${id}`,
      publishedAt: hoursAgo(h),
    });
  const [one, two] = [kev('CVE-2026-1111', 1), kev('CVE-2026-2222', 1)];
  assert.ok(titleSimilarity(one.title, two.title) >= 0.75);
  assert.equal(buildStories([one, two], NOW).length, 2);
  // A headline without an id is close to both. It joins one of them and does not link the two.
  const plain = article({
    sourceId: 'the-hacker-news',
    title: name,
    url: 'https://news.example/router',
    publishedAt: hoursAgo(2),
  });
  assert.ok(titleSimilarity(plain.title, one.title) >= 0.6);
  for (const order of [
    [one, plain, two],
    [two, one, plain],
  ]) {
    const stories = buildStories(order, NOW);
    const holds = (a: Ranked) => stories.find((story) => story.articles.includes(a));
    assert.notEqual(holds(one), holds(two));
  }
  // The same CVE from another source is still one story.
  const again = article({
    sourceId: 'bleeping-computer',
    title: `cve-2026-1111 ${name}`,
    url: 'https://news.example/cve',
  });
  assert.equal(buildStories([one, two, again], NOW).length, 2);
});

test('the top of a fixture day comes out in the expected order', () => {
  const day = [
    article({
      sourceId: 'hacker-news',
      title: 'Old but huge thread about compilers',
      url: 'https://e.example/old',
      score: 600,
      comments: 300,
      publishedAt: hoursAgo(40),
    }),
    article({
      sourceId: 'hacker-news',
      title: 'Fresh launch of a new database engine',
      url: 'https://e.example/db',
      score: 250,
      comments: 90,
      publishedAt: hoursAgo(2),
    }),
    article({
      sourceId: 'dev-to',
      title: 'Fresh launch of a new database engine',
      url: 'https://d.example/db',
      score: 40,
      comments: 5,
      publishedAt: hoursAgo(3),
    }),
    article({
      sourceId: 'hacker-news',
      title: 'Small question about shell quoting',
      url: 'https://e.example/q',
      score: 12,
      comments: 4,
      publishedAt: hoursAgo(1),
    }),
    article({
      sourceId: 'kakao-tech',
      title: 'Notes from our platform team',
      url: 'https://tech.example/n',
      publishedAt: hoursAgo(1),
    }),
    article({
      sourceId: 'dev-to',
      title: 'Medium trending post on testing habits',
      url: 'https://d.example/t',
      score: 80,
      comments: 20,
      publishedAt: hoursAgo(6),
    }),
  ];
  const top = buildStories(day, NOW).map((s) => s.lead.title);
  assert.deepEqual(top, [
    'Fresh launch of a new database engine',
    'Medium trending post on testing habits',
    'Small question about shell quoting',
    'Notes from our platform team',
    'Old but huge thread about compilers',
  ]);
});

/** The grouping rule written out: every pair is compared. Returns the article ids of each group. */
function groupsByPairs(articles: Ranked[]): string[] {
  const at = (a: Ranked) => (a.publishedAt ?? a.firstSeenAt).getTime();
  const group = articles.map((_, i) => i);
  articles.forEach((a, i) =>
    articles.slice(0, i).forEach((b, j) => {
      const near = Math.abs(at(a) - at(b)) <= 72 * 3_600_000;
      if (a.url !== b.url && !(near && titleSimilarity(a.title, b.title) >= 0.75)) return;
      const [from, to] = [group[i], group[j]];
      group.forEach((g, k) => (group[k] = g === from ? to : g));
    }),
  );
  return idGroups([...new Set(group)].map((g) => articles.filter((_, i) => group[i] === g)));
}
const idGroups = (groups: Ranked[][]) =>
  groups
    .map((group) =>
      group
        .map((a) => a.id)
        .sort((a, b) => a - b)
        .join(','),
    )
    .sort();

/** A repeatable random number from 0 up to 1 (mulberry32). */
function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

test('grouping finds the same stories as comparing every pair of titles', () => {
  let merged = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const next = random(seed);
    // Few words and short titles, so many pairs land just above and just below the limit.
    const articles = Array.from({ length: 80 }, (_, i) => {
      const words = Array.from(
        { length: 1 + Math.floor(next() * 9) },
        () => `w${Math.floor(next() * next() * 14)}`,
      );
      return article({
        sourceId: 'x',
        title: words.join(' '),
        url: `https://a.example/${next() < 0.05 ? 'same' : i}`,
        publishedAt: next() < 0.1 ? null : hoursAgo(Math.floor(next() * 160)),
      });
    });
    const groups = idGroups(buildStories(articles, NOW).map((story) => story.articles));
    assert.deepEqual(groups, groupsByPairs(articles), `seed ${seed}`);
    merged += articles.length - groups.length;
  }
  assert.ok(merged > 100);
});

test('grouping 3,000 articles does not hold up the API', () => {
  const next = random(7);
  const articles = Array.from({ length: 3000 }, (_, i) =>
    article({
      sourceId: 'x',
      // A third follow one template, like the CISA entries; the rest are headlines from a common vocabulary.
      title:
        i % 3 === 0
          ? `Vendor ${i} Product Improper Input Validation Vulnerability number ${i}`
          : Array.from({ length: 10 }, () => `word${Math.floor(next() * next() * 4000)}`).join(' '),
      url: `https://a.example/${i}`,
      publishedAt: hoursAgo(next() * 72),
    }),
  );
  const start = performance.now();
  buildStories(articles, NOW);
  const took = performance.now() - start;
  assert.ok(took < 1000, `took ${Math.round(took)} ms`);
});

async function ownDatabase(t: TestContext) {
  const source = new URL(process.env.TEST_DATABASE_URL ?? '');
  const name = `rank_test_${process.pid}_${randomBytes(4).toString('hex')}`;
  const adminUrl = new URL(source);
  adminUrl.pathname = '/postgres';
  const admin = new Pool({ connectionString: adminUrl.toString(), max: 1 });
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(source);
  url.pathname = `/${name}`;
  const pool = new Pool({ connectionString: url.toString() });
  pool.on('error', () => undefined);
  t.after(async () => {
    await pool.end();
    for (let tries = 0; ; tries++) {
      try {
        await admin.query(`DROP DATABASE IF EXISTS ${name}`);
        break;
      } catch (error) {
        if ((error as { code?: string }).code !== '55006' || tries >= 50) throw error;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }
    await admin.end();
  });
  for (const file of [
    '003_articles.sql',
    '004_stories.sql',
    '027_articles_per_source.sql',
    '011_summaries.sql',
    '014_story_state.sql',
    '017_feed_settings.sql',
    '019_held_securities.sql',
    '021_summary_failures.sql',
    '028_summary_usage.sql',
    '031_morning_briefs.sql',
    '032_summary_calls.sql',
  ]) {
    await pool.query(
      readFileSync(join(import.meta.dirname, '../../database/migrations', file), 'utf8'),
    );
  }
  return pool;
}

test('refreshing stories groups stored articles, keeps story ids stable and is safe to repeat', async (t) => {
  if (!process.env.TEST_DATABASE_URL) return t.skip('TEST_DATABASE_URL is not set');
  const pool = await ownDatabase(t);
  await pool.query(
    "INSERT INTO sources (id, name) VALUES ('hacker-news', 'HN'), ('dev-to', 'dev')",
  );
  const item = (url: string, title: string, score: number) => ({
    url,
    title,
    author: null,
    publishedAt: hoursAgo(1),
    score,
    comments: null,
    tags: [],
  });
  await saveItems(pool, 'hacker-news', [
    item('https://a.example/db', 'Fresh launch of a new database engine', 200),
    item('https://a.example/tea', 'Unrelated post about tea', 10),
  ]);
  assert.equal(await refreshStories(pool, NOW), 2);
  const before = await topStories(pool);
  assert.equal(before[0].title, 'Fresh launch of a new database engine');
  await saveItems(pool, 'dev-to', [
    item('https://b.example/db', 'Fresh launch of a new database engine!', 20),
  ]);
  assert.equal(await refreshStories(pool, NOW), 2);
  assert.equal(await refreshStories(pool, NOW), 2);
  const after = await topStories(pool);
  assert.equal(after.length, 2);
  assert.equal(Number(after[0].id), Number(before[0].id));
  assert.equal(after[0].sourceCount, 2);
  assert.ok(after[0].hotScore > before[0].hotScore);
  const orphans = await pool.query(
    'SELECT count(*)::int AS n FROM articles WHERE story_id IS NULL',
  );
  assert.equal(orphans.rows[0].n, 0);
});

const link = (score: number | null, comments: number | null, publishedAt = hoursAgo(1)) => ({
  url: 'https://a.example/db',
  title: 'Fresh launch of a new database engine',
  author: null,
  publishedAt,
  score,
  comments,
  tags: [],
});

test('one link from two sources is two articles with their own points and one story with both sources', async (t) => {
  if (!process.env.TEST_DATABASE_URL) return t.skip('TEST_DATABASE_URL is not set');
  const pool = await ownDatabase(t);
  await pool.query(
    "INSERT INTO sources (id, name) VALUES ('hacker-news', 'HN'), ('lobsters', 'Lobsters')",
  );
  assert.equal(await saveItems(pool, 'hacker-news', [link(300, 120)]), 1);
  assert.equal(await saveItems(pool, 'lobsters', [link(20, 4)]), 1);
  const rows = await pool.query(
    'SELECT source_id, score, comments FROM articles ORDER BY source_id',
  );
  assert.deepEqual(rows.rows, [
    { source_id: 'hacker-news', score: 300, comments: 120 },
    { source_id: 'lobsters', score: 20, comments: 4 },
  ]);
  assert.equal(await refreshStories(pool, NOW), 1);
  const stories = await topStories(pool);
  assert.equal(stories.length, 1);
  assert.equal(stories[0].sourceCount, 2);
});

test('a link that a second source brings up weeks later joins the story it already has', async (t) => {
  if (!process.env.TEST_DATABASE_URL) return t.skip('TEST_DATABASE_URL is not set');
  const pool = await ownDatabase(t);
  await pool.query(
    "INSERT INTO sources (id, name) VALUES ('hacker-news', 'HN'), ('lobsters', 'Lobsters')",
  );
  const then = hoursAgo(24 * 20);
  await saveItems(pool, 'hacker-news', [link(300, 120, then)]);
  await refreshStories(pool, then);
  const [before] = await topStories(pool);
  await saveItems(pool, 'lobsters', [link(20, 4)]);
  assert.equal(await refreshStories(pool, NOW), 1);
  const after = await topStories(pool);
  assert.equal(after.length, 1);
  assert.equal(Number(after[0].id), Number(before.id));
  assert.equal(after[0].sourceCount, 2);
});

test('two regroups at the same moment finish without an error and leave one story per group', async (t) => {
  if (!process.env.TEST_DATABASE_URL) return t.skip('TEST_DATABASE_URL is not set');
  const pool = await ownDatabase(t);
  await pool.query(
    "INSERT INTO sources (id, name) VALUES ('hacker-news', 'HN'), ('dev-to', 'dev')",
  );
  // Five rounds of new articles, so the overlap does not depend on one lucky moment.
  for (let round = 1; round <= 5; round++) {
    const items = Array.from({ length: 40 }, (_, i) => ({
      ...link(10 + i, 1),
      url: `https://a.example/${round}/${i}`,
      title: `word${round}x${i} other${round}x${i} third${round}x${i}`,
    }));
    await saveItems(pool, 'hacker-news', items);
    await saveItems(pool, 'dev-to', items);
    const counts = await Promise.all([refreshStories(pool, NOW), refreshStories(pool, NOW)]);
    assert.deepEqual(counts, [40 * round, 40 * round]);
  }
  const state = await pool.query<{ stories: number; used: number; loose: number }>(
    `SELECT (SELECT count(*) FROM stories)::int AS stories,
            (SELECT count(DISTINCT story_id) FROM articles)::int AS used,
            (SELECT count(*) FROM articles WHERE story_id IS NULL)::int AS loose`,
  );
  assert.deepEqual(state.rows[0], { stories: 200, used: 200, loose: 0 });
  // The stories created in one statement each got the title of their own articles.
  const mixed = await pool.query(
    'SELECT 1 FROM articles a JOIN stories s ON s.id = a.story_id WHERE s.title <> a.title',
  );
  assert.equal(mixed.rowCount, 0);
});

test('a merged story hands its bookmark, read mark and summary to the story that stays', async (t) => {
  if (!process.env.TEST_DATABASE_URL) return t.skip('TEST_DATABASE_URL is not set');
  const pool = await ownDatabase(t);
  await pool.query(
    "INSERT INTO sources (id, name) VALUES ('hacker-news', 'HN'), ('lobsters', 'Lobsters')",
  );
  // Only a story of the last hours is summarized, so this test runs on the real clock.
  const now = new Date();
  const post = (url: string, title: string) => ({ ...link(10, 1, now), url, title });
  const a = post('https://a.example/one', 'alpha beta gamma delta');
  const b = post('https://b.example/two', 'wholly separate headline here');
  await saveItems(pool, 'hacker-news', [a]);
  await refreshStories(pool, now);
  await saveItems(pool, 'hacker-news', [b]);
  await refreshStories(pool, now);
  const [storyA, storyB] = (
    await pool.query<{ id: string }>('SELECT id FROM stories ORDER BY id')
  ).rows.map((row) => Number(row.id));

  // Story B is summarized first, then bookmarked and read; story A is only read, later than B.
  let calls = 0;
  const ai = {
    summarize: () => {
      calls++;
      return Promise.resolve({ summary: 'about B', tags: ['b'], model: 'm', tokens: 40 });
    },
  };
  await pool.query('UPDATE stories SET hot_score = CASE id WHEN $1 THEN 9 ELSE 1 END', [storyB]);
  const run = () => summarizeTop(pool, ai, { dailyTokens: 1500, log: () => undefined });
  assert.deepEqual(await run(), { made: 1, stopped: 'budget' });
  await setStoryState(pool, storyB, { read: true, bookmarked: true });
  await setStoryState(pool, storyA, { read: true });
  const readB = await pool.query(
    'SELECT read_at, bookmarked_at FROM story_state WHERE story_id = $1',
    [storyB],
  );
  const used = () => pool.query<{ tokens: number }>('SELECT tokens FROM summary_usage');
  assert.deepEqual((await used()).rows, [{ tokens: 40 }]);

  // Another source carries A's headline under B's link, which joins the two.
  await saveItems(pool, 'lobsters', [post('https://b.example/two', 'alpha beta gamma delta')]);
  assert.equal(await refreshStories(pool, now), 1);
  const saved = await listFeed(pool, {
    topic: 'dev',
    q: '',
    bookmarked: true,
    unread: false,
    limit: 10,
    offset: 0,
  });
  assert.deepEqual(
    saved.map((item) => [item.id, item.summary, item.read, item.bookmarked]),
    [[storyA, 'about B', true, true]],
  );
  const state = await pool.query('SELECT story_id, read_at, bookmarked_at FROM story_state');
  assert.deepEqual(state.rows, [{ story_id: String(storyA), ...readB.rows[0] }]);
  assert.deepEqual((await used()).rows, [{ tokens: 40 }]);
  // The link has its summary, so another run with room in the budget asks for nothing.
  await summarizeTop(pool, ai, { dailyTokens: 100_000, log: () => undefined });
  assert.equal(calls, 1);
});

test('a story that keeps some of its articles keeps its own bookmark and summary', async (t) => {
  if (!process.env.TEST_DATABASE_URL) return t.skip('TEST_DATABASE_URL is not set');
  const pool = await ownDatabase(t);
  await pool.query("INSERT INTO sources (id, name) VALUES ('hacker-news', 'HN')");
  await saveItems(pool, 'hacker-news', [
    { ...link(300, 1), url: 'https://a.example/1', title: 'alpha beta gamma delta' },
    { ...link(5, 1), url: 'https://a.example/2', title: 'wholly separate headline here' },
  ]);
  // One story holds both articles, as after an older grouping rule; the regroup splits it.
  await pool.query("INSERT INTO stories (title, url) VALUES ('both', 'https://a.example/1')");
  await pool.query('UPDATE articles SET story_id = 1');
  await setStoryState(pool, 1, { bookmarked: true });
  assert.equal(await refreshStories(pool, NOW), 2);
  const state = await pool.query<{ story_id: string }>('SELECT story_id FROM story_state');
  assert.deepEqual(state.rows, [{ story_id: '1' }]);
});
