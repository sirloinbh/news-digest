import { AI_BLOCKED_SOURCES } from './sources/economy-news.js';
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
   * The article whose title and link the story shows: the hottest one. An article from `AI_BLOCKED_SOURCES` leads only
   * when there is no other: its row is deleted early (retention), and its title must not stay behind on the story.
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
  const left = tokens(a);
  const right = tokens(b);
  if (left.size < MIN_TOKENS || right.size < MIN_TOKENS) return 0;
  let shared = 0;
  for (const word of left) if (right.has(word)) shared++;
  return shared / (left.size + right.size - shared);
}

/**
 * Groups articles by the same link or a near-identical title. A title match counts only when both were published
 * within three days of each other, so a repeated headline months apart stays two stories.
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
  for (let x = 0; x < sorted.length; x++) {
    for (let y = x + 1; y < sorted.length; y++) {
      const a = articles[sorted[x]];
      const b = articles[sorted[y]];
      if (when(b) - when(a) > GROUP_WINDOW_HOURS * HOUR) break;
      if (titleSimilarity(a.title, b.title) >= SIMILARITY) union(sorted[x], sorted[y]);
    }
  }
  const groups = new Map<number, Ranked[]>();
  articles.forEach((article, i) => {
    const root = find(i);
    groups.set(root, [...(groups.get(root) ?? []), article]);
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
    const lead = scored.find(({ article }) => !AI_BLOCKED_SOURCES.includes(article.sourceId));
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
