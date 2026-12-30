import { z } from 'zod';

import { clipText } from '../collect/text.js';
import type { Http } from '../collect/types.js';

// Long technical articles for the weekly deep read (#198). Only DEV Community (dev.to): its official API gives the full
// text and its robots.txt allows use as input for an AI (`ai-input=yes`, docs/sources.md). The text stays in memory for
// one request to shared-ai and is never stored or shown.

const LIST = 'https://dev.to/api/articles?top=7&per_page=100';
const MIN_MINUTES = 7;
/** A post of many pictures or embeds has a long reading time and little text. */
const MIN_CHARS = 6000;
/** shared-ai takes 60,000 characters in one message, with the task. */
const MAX_CHARS = 50_000;
/** Talk, contests and careers: long posts, but nothing to study. */
const NOT_TECHNICAL = new Set([
  'buildinpublic',
  'career',
  'community',
  'discuss',
  'jokes',
  'mentalhealth',
  'news',
  'startup',
  'watercooler',
]);
/** A post about the owner's stack counts as if it had this many times the reactions, like in the feed. */
const STACK_BOOST = 1.5;

const listed = z.object({
  id: z.number().int(),
  title: z.string(),
  url: z.string().startsWith('https://dev.to/'),
  reading_time_minutes: z.number(),
  public_reactions_count: z.number().default(0),
  tag_list: z.array(z.string()).max(50).default([]),
  ai_disclosure_level: z.string().nullish(),
  user: z.object({ name: z.string().nullish(), username: z.string() }),
});
const body = z.object({ body_markdown: z.string() });

export type Article = {
  id: number;
  title: string;
  url: string;
  author: string;
  minutes: number;
};

/**
 * The long technical posts among the top 100 of the last seven days, best first: by reactions, with a boost for the
 * stack keywords. One post an author, and none that its author marked as written by an AI alone. An entry that does not
 * have the expected fields is skipped.
 */
export async function longArticles(http: Http, stack: readonly string[]): Promise<Article[]> {
  const words = new Set(stack.map((word) => word.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')));
  const response = await http.get(LIST);
  const authors = new Set<string>();
  return z
    .array(z.unknown())
    .max(200)
    .parse(JSON.parse(response.body))
    .flatMap((entry) => listed.safeParse(entry).data ?? [])
    .filter(
      (a) =>
        a.reading_time_minutes >= MIN_MINUTES &&
        a.ai_disclosure_level !== 'fully_autonomous' &&
        !a.tag_list.some((tag) => NOT_TECHNICAL.has(tag) || tag.endsWith('challenge')),
    )
    .map((a) => ({
      a,
      score:
        a.public_reactions_count * (a.tag_list.some((tag) => words.has(tag)) ? STACK_BOOST : 1),
    }))
    .sort((x, y) => y.score - x.score)
    .flatMap(({ a }) => {
      if (authors.has(a.user.username)) return [];
      authors.add(a.user.username);
      return {
        id: a.id,
        title: clipText(a.title, 300),
        url: a.url,
        author: clipText(a.user.name || a.user.username, 80),
        minutes: Math.round(a.reading_time_minutes),
      };
    });
}

/** The text of an article, or null when it is too short to study. Long ones are cut. */
export async function articleText(http: Http, article: Article): Promise<string | null> {
  const response = await http.get(`https://dev.to/api/articles/${article.id}`);
  const text = body.parse(JSON.parse(response.body)).body_markdown.trim();
  return text.length < MIN_CHARS ? null : text.slice(0, MAX_CHARS);
}
