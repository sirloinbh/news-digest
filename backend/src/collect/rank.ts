import { extractCveIds } from '../security-feeds/severity.js';
import { AI_BLOCKED_SOURCES, SHORT_KEPT_SOURCES } from './sources/economy-news.js';
import { urlKey } from './url.js';

// Hotness and story grouping (#4). Pure functions: the database side is in stories.ts.

/** The fields of a stored article that ranking and grouping read. */
export type Ranked = {
  id: number;
  sourceId: string;
  url: string;
  title: string;
  score: number | null;
  comments: number | null;
  publishedAt: Date | null;
  firstSeenAt: Date;
};

/** A story is a group of articles about the same link or the same headline. */
export type Story = {
  articles: Ranked[];
  /**
   * The article whose title and link the story shows: the hottest one. An article from `SHORT_KEPT_SOURCES` leads only
   * when there is no other: its row is deleted early (retention), and its title must not stay behind on the story. One
   * from `AI_BLOCKED_SOURCES` gives way too: once its row is gone, an AI may read the story with the title it has.
   */
  lead: Ranked;
  hotScore: number;
  sourceCount: number;
};

/** What a "big" score and comment count look like per source, so points from different sources compare. */
const SCALE: Record<string, { score: number; comments: number }> = {
  'hacker-news': { score: 300, comments: 150 },
  lobsters: { score: 60, comments: 40 },
  'dev-to': { score: 150, comments: 30 },
  'github-rising': { score: 300, comments: 50 },
};
const DEFAULT_SCALE = { score: 100, comments: 50 };
/** An item with no points or comments (a feed post, an advisory) still counts: an editor chose to publish it. */
const UNSCORED = 0.3;
const HALF_LIFE_HOURS = 12;
/** Each extra source that carries the story adds this much, up to the cap. */
const SOURCE_BONUS = 0.25;
const SOURCE_BONUS_CAP = 1;
/** Two articles are the same story only if they were published within this many hours of each other. */
const GROUP_WINDOW_HOURS = 72;
const SIMILARITY = 0.75;
const MIN_TOKENS = 3;

const HOUR = 3_600_000;
const when = (a: Ranked) => (a.publishedAt ?? a.firstSeenAt).getTime();

/** Hotness from 0 to 1 before the source bonus: normalized points and comments, halved every 12 hours of age. */
export function hotScore(article: Ranked, now: Date): number {
  const scale = SCALE[article.sourceId] ?? DEFAULT_SCALE;
  const unit = (value: number | null, max: number) =>
    value === null ? null : Math.min(1, Math.log1p(Math.max(0, value)) / Math.log1p(max));
  const points = unit(article.score, scale.score);
  const talk = unit(article.comments, scale.comments);
  const base =
    points === null && talk === null ? UNSCORED : 0.7 * (points ?? 0) + 0.3 * (talk ?? points ?? 0);
  const ageHours = Math.max(0, (now.getTime() - when(article)) / HOUR);
  return base * Math.pow(0.5, ageHours / HALF_LIFE_HOURS);
}

function tokens(title: string): Set<string> {
  return new Set(
    title
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter((word) => word.length >= 2),
  );
}

/** Share of words two titles have in common (0 to 1). */
export function titleSimilarity(a: string, b: string): number {
  return similarity(tokens(a), tokens(b));
}

function similarity(left: Set<string>, right: Set<string>): number {
  if (left.size < MIN_TOKENS || right.size < MIN_TOKENS) return 0;
  let shared = 0;
  for (const word of left) if (right.has(word)) shared++;
  return shared / (left.size + right.size - shared);
}

/**
 * For each title, the words that decide which other titles it is compared with. Two titles that reach SIMILARITY share
 * at least that part of the words of each, so at most a quarter of a title's words are missing from the other one. With
 * every title's words in one fixed order, the first quarter plus one of both must then have a word in common. The
 * order is rarest first, so a template or a common word brings few candidates.
 */
function rareWords(titles: Set<string>[]): string[][] {
  const count = new Map<string, number>();
  for (const words of titles) for (const word of words) count.set(word, (count.get(word) ?? 0) + 1);
  return titles.map((words) => {
    if (words.size < MIN_TOKENS) return [];
    const ordered = [...words].sort(
      (a, b) => count.get(a)! - count.get(b)! || (a < b ? -1 : a > b ? 1 : 0),
    );
    return ordered.slice(0, words.size - Math.ceil(SIMILARITY * words.size) + 1);
  });
}

/**
 * Groups articles by the same link or a near-identical title. A title match counts only when both were published
 * within three days of each other, so a repeated headline months apart stays two stories. The API answers no request
 * while this runs, so a title is only compared with titles that share one of its rare words.
 *
 * Titles never join two groups that name different CVE ids: the CISA entries follow a template, so two flaws of one
 * product read almost the same. The check is on the whole group, so a third title without an id cannot link them.
 */
function groupArticles(articles: Ranked[]): Ranked[][] {
  const parent = articles.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const union = (a: number, b: number) => {
    parent[find(a)] = find(b);
  };
  const keys = new Map<string, number>();
  articles.forEach((article, i) => {
    const key = urlKey(article.url);
    if (!key) return;
    const seen = keys.get(key);
    if (seen === undefined) keys.set(key, i);
    else union(i, seen);
  });
  const sorted = articles.map((_, i) => i).sort((a, b) => when(articles[a]) - when(articles[b]));
  // The CVE ids named in each group, kept on the group's root.
  const cves = new Map<number, Set<string>>();
  const addCves = (root: number, ids: Iterable<string>) => {
    const known = cves.get(root) ?? new Set<string>();
    for (const id of ids) known.add(id);
    if (known.size > 0) cves.set(root, known);
  };
  articles.forEach((article, i) => addCves(find(i), extractCveIds(article.title)));
  const otherCve = (a: number, b: number) => {
    const left = cves.get(find(a));
    const right = cves.get(find(b));
    return left !== undefined && right !== undefined && ![...left].some((id) => right.has(id));
  };
  const titles = articles.map((article) => tokens(article.title));
  const rare = rareWords(titles);
  // Rare word -> the articles seen so far that have it, oldest first.
  const seenWith = new Map<string, number[]>();
  for (const x of sorted) {
    const oldest = when(articles[x]) - GROUP_WINDOW_HOURS * HOUR;
    const compared = new Set<number>();
    for (const word of rare[x]) {
      const others = seenWith.get(word);
      if (!others) {
        seenWith.set(word, [x]);
        continue;
      }
      for (let i = others.length - 1; i >= 0 && when(articles[others[i]]) >= oldest; i--) {
        const y = others[i];
        if (compared.has(y)) continue;
        compared.add(y);
        if (find(x) === find(y) || similarity(titles[x], titles[y]) < SIMILARITY) continue;
        if (otherCve(x, y)) continue;
        const ids = [...(cves.get(find(x)) ?? []), ...(cves.get(find(y)) ?? [])];
        union(x, y);
        addCves(find(x), ids);
      }
      others.push(x);
    }
  }
  const groups = new Map<number, Ranked[]>();
  articles.forEach((article, i) => {
    const root = find(i);
    const group = groups.get(root);
    if (group) group.push(article);
    else groups.set(root, [article]);
  });
  return [...groups.values()];
}

/** Groups the articles into stories and ranks them, hottest first (ties: newest, then lowest id). */
export function buildStories(articles: Ranked[], now: Date): Story[] {
  const stories = groupArticles(articles).map((group) => {
    const scored = group.map((article) => ({ article, hot: hotScore(article, now) }));
    scored.sort((a, b) => b.hot - a.hot || a.article.id - b.article.id);
    const sourceCount = new Set(group.map((a) => a.sourceId)).size;
    const bonus = Math.min(SOURCE_BONUS_CAP, SOURCE_BONUS * (sourceCount - 1));
    const lead =
      scored.find(({ article }) => !AI_BLOCKED_SOURCES.includes(article.sourceId)) ??
      scored.find(({ article }) => !SHORT_KEPT_SOURCES.includes(article.sourceId));
    return {
      articles: group,
      lead: (lead ?? scored[0]).article,
      hotScore: scored[0].hot * (1 + bonus),
      sourceCount,
    };
  });
  return stories.sort(
    (a, b) => b.hotScore - a.hotScore || when(b.lead) - when(a.lead) || a.lead.id - b.lead.id,
  );
}
