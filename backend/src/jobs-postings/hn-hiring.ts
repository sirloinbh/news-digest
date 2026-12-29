import { z } from 'zod';

import { clipText, stripTags } from '../collect/text.js';
import type { Posting, PostingAdapter } from './types.js';

// The monthly "Ask HN: Who is hiring?" thread (docs/sources.md: Use with conditions). It is read through the official
// Hacker News API with no key. Comments are user text, so only the first line and the link are kept, never the body.
const BASE = 'https://hacker-news.firebaseio.com/v0';
const THREAD_TITLE = /^Ask HN: Who is hiring\?/i;
// How many of the newest thread submissions to look through, and how many top-level comments to read in one run.
const RECENT_SUBMISSIONS = 6;
const MAX_COMMENTS = 200;
const FIRST_LINE_MAX = 300;
/** A post is taken as over after this many days even when no newer thread is found (they are monthly). */
const MAX_AGE_DAYS = 45;

const ids = z.array(z.number().int()).max(10_000);
const item = z.object({
  id: z.number().int(),
  type: z.string().optional(),
  title: z.string().optional(),
  text: z.string().optional(),
  time: z.number().optional(),
  kids: z.array(z.number().int()).max(10_000).optional(),
  dead: z.boolean().optional(),
  deleted: z.boolean().optional(),
});

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  '#x27': "'",
  '#x2F': '/',
};

/** HN comment HTML to plain text lines: `<p>` and `<br>` become line breaks, other tags and entities are removed. */
export function commentLines(html: string): string[] {
  return stripTags(html.replace(/<(p|br)\s*\/?>/gi, '\n'))
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
      if (name in ENTITIES) return ENTITIES[name];
      const code = name.startsWith('#x')
        ? parseInt(name.slice(2), 16)
        : name.startsWith('#')
          ? Number(name.slice(1))
          : NaN;
      return Number.isInteger(code) && code > 0 && code < 0x110000
        ? String.fromCodePoint(code)
        : whole;
    })
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

const REMOTE = /\bremote\b/i;
const KOREA = /\b(korea|seoul|south korea|kr)\b|한국|서울/i;

// Stack words to tag. A word is matched whole, case-insensitive; the tag is the key.
const STACK: Record<string, RegExp> = {
  typescript: /\btypescript\b/i,
  javascript: /\bjavascript\b/i,
  react: /\breact(\.js|js)?\b/i,
  node: /\bnode(\.js|js)?\b/i,
  python: /\bpython\b/i,
  go: /\bgolang\b|\bgo\b(?=[,/ |)])/i,
  rust: /\brust\b/i,
  java: /\bjava\b/i,
  kotlin: /\bkotlin\b/i,
  swift: /\bswift\b/i,
  ruby: /\bruby\b/i,
  php: /\bphp\b/i,
  'c++': /c\+\+/i,
  aws: /\baws\b/i,
  kubernetes: /\bkubernetes\b|\bk8s\b/i,
  postgres: /\bpostgres(ql)?\b/i,
  ai: /\b(llm|machine learning|ml|ai)\b/i,
};

function stackTags(text: string): string[] {
  return Object.entries(STACK)
    .filter(([, pattern]) => pattern.test(text))
    .map(([tag]) => tag);
}

/** A matching comment becomes a posting, or null when it does not mention remote work or Korea. */
export function toPosting(comment: z.infer<typeof item>): Posting | null {
  if (comment.dead || comment.deleted || !comment.text) return null;
  const lines = commentLines(comment.text);
  const first = lines[0];
  if (!first) return null;
  const text = lines.join('\n');
  const remote = REMOTE.test(text);
  const korea = KOREA.test(text);
  if (!remote && !korea) return null;
  const segments = first
    .split('|')
    .map((part) => part.trim())
    .filter(Boolean);
  return {
    externalId: String(comment.id),
    url: `https://news.ycombinator.com/item?id=${comment.id}`,
    title: clipText(first, FIRST_LINE_MAX),
    company: clipText(segments[0] ?? 'Unknown', 120),
    location: [remote ? 'Remote' : null, korea ? 'Korea' : null].filter(Boolean).join(', '),
    experience: null,
    experienceMin: null,
    experienceMax: null,
    deadline: null,
    postedAt: comment.time ? new Date(comment.time * 1000) : null,
    tags: stackTags(text),
  };
}

async function read(http: Parameters<PostingAdapter['fetch']>[0], id: number) {
  const response = await http.get(`${BASE}/item/${id}.json`);
  const parsed = item.safeParse(JSON.parse(response.body));
  return parsed.success ? parsed.data : null;
}

export const hnHiring: PostingAdapter = {
  id: 'hn-hiring',
  name: 'Hacker News Who is hiring',
  cron: '0 8 * * *',
  keyEnv: null,
  needsKeywords: false,
  async fetch(http) {
    const user = z
      .object({ submitted: ids.optional() })
      .parse(JSON.parse((await http.get(`${BASE}/user/whoishiring.json`)).body));
    let thread: z.infer<typeof item> | null = null;
    for (const id of (user.submitted ?? []).slice(0, RECENT_SUBMISSIONS)) {
      const candidate = await read(http, id);
      if (
        candidate &&
        !candidate.dead &&
        !candidate.deleted &&
        candidate.type === 'story' &&
        THREAD_TITLE.test(candidate.title ?? '')
      ) {
        thread = candidate;
        break;
      }
    }
    const tooOld = new Date(Date.now() - MAX_AGE_DAYS * 86_400_000);
    // No thread found is an answer, not an error: nothing is collected, and only posts that are too old are closed.
    if (!thread) return { postings: [], complete: false, openSince: tooOld };
    const kids = thread.kids ?? [];
    const postings: Posting[] = [];
    for (const id of kids.slice(0, MAX_COMMENTS)) {
      const comment = await read(http, id);
      const posting = comment ? toPosting(comment) : null;
      if (posting) postings.push(posting);
    }
    // A comment is never older than its thread, so this closes the posts of the earlier threads and only those.
    const openSince = thread.time ? new Date(thread.time * 1000) : tooOld;
    return { postings, complete: kids.length <= MAX_COMMENTS, openSince };
  },
};
