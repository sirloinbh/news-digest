import { type FeedItem, listFeed } from '../feed/store.js';
import { type Topic, TOPICS } from '../feed/topics.js';
import type { Db } from '../routes/shared.js';
import type { JobLog, JobQueue } from '../standard/jobs.js';
import { type AskAi, JobOff, LimitReached, SummaryFailed } from './shared-ai.js';

// The written morning brief (#199): one page a day about the top stories, above the lists of the Briefing page. The
// model and the monthly dollar cap belong to the job in shared-ai (service-jobs.ts there), and its AI_JOBS_OFF turns the
// job off. Only titles, sources and our own summaries are sent, and no story with an article from `AI_BLOCKED_SOURCES`.

const BRIEF_JOB = 'news-digest-brief';
/** 07:15 Asia/Seoul: before the briefing of 07:30 and its push. */
const BRIEF_CRON = '15 7 * * *';
/** Stories sent for each topic at most. */
const PER_TOPIC: Record<Topic, number> = { dev: 15, security: 10, economy: 10 };
/** shared-ai waits up to 8 minutes for Claude. */
const TIMEOUT_MS = 510_000;

const HEADINGS: Record<Topic, string> = {
  dev: 'Developer',
  security: 'Security',
  economy: 'Economy',
};

export type Picked = { topic: Topic; story: FeedItem };

export type Brief = { text: string; createdAt: string };

/** The fresh top stories of each topic that may go to an AI, without those of the last brief. A story counts once. */
export async function pickStories(db: Db): Promise<Picked[]> {
  const last = await db.query<{ story_ids: (string | number)[] }>(
    'SELECT story_ids FROM morning_briefs ORDER BY day DESC LIMIT 1',
  );
  const seen = new Set((last.rows[0]?.story_ids ?? []).map(Number));
  const picked: Picked[] = [];
  for (const topic of TOPICS) {
    const items = await listFeed(db, {
      topic,
      q: '',
      bookmarked: false,
      unread: false,
      // Enough to fill the list after the seen ones are taken out.
      limit: PER_TOPIC[topic] + seen.size,
      offset: 0,
      forAi: true,
      freshOnly: true,
    });
    for (const story of items.filter((item) => !seen.has(item.id)).slice(0, PER_TOPIC[topic])) {
      seen.add(story.id);
      picked.push({ topic, story });
    }
  }
  return picked;
}

function briefPrompt(picked: Picked[]): string {
  const lines = picked.map(({ topic, story }, i) => {
    const summary = story.summary ? ` | ${story.summary.replace(/\s+/g, ' ')}` : '';
    return `[${i + 1}] ${HEADINGS[topic]} | ${story.title} | ${story.sources.join(', ')}${summary}`;
  });
  return [
    'Write the morning news brief for a Korean software developer, in Korean, as one page of about 500 to 700 words.',
    'Form: Markdown. Start with "## 오늘의 핵심" and the three most important points as a list. Then "## 개발", "## 보안" and',
    '"## 경제", each with short paragraphs that group related stories and say why they matter to a developer. Leave out a',
    'section that has no story, and leave out stories that do not matter.',
    'After each statement name its story by number in square brackets, for example [3]. Write no links yourself.',
    'You only have titles, sources and short summaries. Do not add facts that are not in them, and give no investment advice.',
    '',
    'Stories (number, topic, title, sources, summary):',
    ...lines,
  ].join('\n');
}

/**
 * Turns the story numbers in the answer into links to the stories, named by their first source. A link that the answer
 * brings itself keeps its text only, and a number without a story is removed.
 */
export function linkStories(text: string, stories: { url: string; sources: string[] }[]): string {
  return text
    .replace(/\[([^\][]*)\]\([^)]*\)/g, (_, label: string) =>
      /^\d+$/.test(label) ? `[${label}]` : label,
    )
    .replace(/\[(\d{1,3}(?:\s*,\s*\d{1,3})*)\]/g, (_, numbers: string) =>
      numbers
        .split(',')
        .flatMap((n) => stories[Number(n) - 1] ?? [])
        .map(({ url, sources }) => {
          const target = url.replace(/\(/g, '%28').replace(/\)/g, '%29');
          return `([${(sources[0] ?? 'source').replace(/[[\]]/g, '')}](${target}))`;
        })
        .join(' '),
    );
}

/**
 * Writes today's brief once. Without a fresh story there is no call to shared-ai. An outage or an unusable answer throws,
 * so the job runner tries again; a job that is off or over its cap ends the run quietly until the next day.
 */
export async function makeBrief(
  db: Db,
  ai: AskAi,
  log: JobLog,
): Promise<{ made: boolean; reason?: 'exists' | 'no-story' | 'off' | 'limit' }> {
  const today = await db.query(
    `SELECT 1 FROM morning_briefs WHERE day = (now() AT TIME ZONE 'Asia/Seoul')::date`,
  );
  if ((today.rowCount ?? 0) > 0) return { made: false, reason: 'exists' };
  const picked = await pickStories(db);
  if (picked.length === 0) return { made: false, reason: 'no-story' };
  let text: string;
  let tokens: number;
  try {
    ({ text, tokens } = await ai.ask(BRIEF_JOB, briefPrompt(picked), { timeoutMs: TIMEOUT_MS }));
  } catch (error) {
    if (error instanceof JobOff) return { made: false, reason: 'off' };
    if (error instanceof LimitReached) {
      log({ level: 'error', event: 'brief_limit_reached' });
      return { made: false, reason: 'limit' };
    }
    throw error;
  }
  const stories = picked.map(({ story }) => story);
  const body = linkStories(text, stories).trim();
  if (!body) throw new SummaryFailed('shared-ai answered with an empty brief', tokens);
  await db.query(
    `INSERT INTO morning_briefs (day, body, story_ids)
     VALUES ((now() AT TIME ZONE 'Asia/Seoul')::date, $1, $2::bigint[]) ON CONFLICT (day) DO NOTHING`,
    [body, stories.map((story) => story.id)],
  );
  return { made: true };
}

/** The brief of a day (`YYYY-MM-DD`), or null. */
export async function readBrief(db: Db, day: string): Promise<Brief | null> {
  const result = await db.query<{ body: string; created_at: Date }>(
    'SELECT body, created_at FROM morning_briefs WHERE day = $1',
    [day],
  );
  const row = result.rows[0];
  return row ? { text: row.body, createdAt: row.created_at.toISOString() } : null;
}

export function briefQueue(db: Db, ai: AskAi, log: JobLog): JobQueue {
  return {
    name: 'morning-brief',
    policy: 'singleton',
    schedule: BRIEF_CRON,
    expireInSeconds: 900,
    // Each try may pay for the whole answer again.
    retryLimit: 2,
    async handler() {
      const result = await makeBrief(db, ai, log);
      log({ event: 'brief_done', ...result });
      return result;
    },
  };
}
