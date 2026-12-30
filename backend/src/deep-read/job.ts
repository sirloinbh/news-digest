import { type AskAi, JobOff, LimitReached, SummaryFailed } from '../ai/shared-ai.js';
import type { Http } from '../collect/types.js';
import { readSettings } from '../feed/settings.js';
import type { Db } from '../routes/shared.js';
import type { JobLog, JobQueue } from '../standard/jobs.js';
import { type Article, articleText, longArticles } from './articles.js';
import { countWeek, knownUrls, saveNotes } from './store.js';

// The weekly deep read (#198): study notes from five long articles, one request to shared-ai each. The model and the
// monthly dollar cap belong to the job in shared-ai (service-jobs.ts there), and its AI_JOBS_OFF turns the job off.

const DEEP_READ_JOB = 'news-digest-deep-read';
/** Saturday 08:00 Asia/Seoul, so the notes are there for the weekend. */
const DEEP_READ_CRON = '0 8 * * 6';
const PER_WEEK = 5;
/** Requests in one run at most: an unusable answer is paid for too. */
const MAX_REQUESTS = 6;
/** shared-ai waits up to 8 minutes for Claude. */
const TIMEOUT_MS = 510_000;

function notesPrompt(article: Article, text: string): string {
  return [
    'Write study notes in Korean about the article below, for a software developer who wants to learn from it without',
    'reading it first. About 900 to 1300 words.',
    'Form: Markdown with these parts, in this order:',
    '"## 한 줄 요약", "## 핵심 내용" (the ideas in your own words, with the reasons), "## 알아둘 배경 지식" (terms and concepts',
    'the article takes for granted), "## 실무에 적용하기" (when to use it, limits, what to check), "## 스스로 확인하기" (five',
    'questions, each with its answer right below it).',
    'Use only headings, paragraphs, bold, one-level lists, inline code and short code blocks. No tables, links or images.',
    'Use your own words: do not copy or translate whole passages. Say so where the article gives no evidence for a claim,',
    'and mark what you add from general knowledge.',
    '',
    `Title: ${article.title}`,
    `Author: ${article.author}`,
    'Article:',
    text,
  ].join('\n');
}

/** Web links in the notes keep their text only: the page links to the article itself. */
const withoutLinks = (notes: string) =>
  notes.replace(/!?\[([^\][]*)\]\(\s*https?:[^)]*\)/gi, '$1').trim();

/**
 * Writes the notes that this week still lacks. Each one is stored at once, so a run after an outage goes on with the
 * rest. An unusable answer skips its article. An outage throws, so the job runner tries again; a job that is off or over
 * its cap ends the run quietly until the next week.
 */
export async function writeDeepReads(
  db: Db,
  ai: AskAi,
  http: Http,
  log: JobLog,
): Promise<{ made: number; stopped: 'done' | 'off' | 'limit' }> {
  let missing = PER_WEEK - (await countWeek(db));
  let made = 0;
  if (missing <= 0) return { made, stopped: 'done' };
  const known = await knownUrls(db);
  const articles = await longArticles(http, (await readSettings(db)).stack);
  let requests = 0;
  for (const article of articles) {
    if (missing <= 0 || requests >= MAX_REQUESTS) break;
    if (known.has(article.url)) continue;
    const text = await articleText(http, article);
    if (!text) continue;
    requests++;
    try {
      const answer = await ai.ask(DEEP_READ_JOB, notesPrompt(article, text), {
        timeoutMs: TIMEOUT_MS,
      });
      const notes = withoutLinks(answer.text);
      if (!notes) throw new SummaryFailed('shared-ai answered with empty notes', answer.tokens);
      await saveNotes(db, article, notes);
      made++;
      missing--;
    } catch (error) {
      if (error instanceof JobOff) return { made, stopped: 'off' };
      if (error instanceof LimitReached) {
        log({ level: 'error', event: 'deep_read_limit_reached', made });
        return { made, stopped: 'limit' };
      }
      if (!(error instanceof SummaryFailed)) throw error;
      log({ level: 'error', event: 'deep_read_failed', message: error.message.slice(0, 200) });
    }
  }
  return { made, stopped: 'done' };
}

export function deepReadQueue(db: Db, ai: AskAi, http: Http, log: JobLog): JobQueue {
  return {
    name: 'deep-read',
    policy: 'singleton',
    schedule: DEEP_READ_CRON,
    // Six answers of up to 8.5 minutes each, and a little more.
    expireInSeconds: 3300,
    async handler() {
      const result = await writeDeepReads(db, ai, http, log);
      log({ event: 'deep_read_done', ...result });
      return result;
    },
  };
}
