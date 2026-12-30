// The shared-ai service caller (docs/adr/0019 in project-standards): `POST /api/service/chat` with the app's bearer
// token. All Claude use goes through it so shared-ai counts the tokens. Server to server only.

import { clipText } from '../collect/text.js';

export type Fetch = typeof fetch;

type SummaryResult = { summary: string; tags: string[]; model: string };

/** Thrown when shared-ai says the monthly limit is reached: the caller stops for the day instead of retrying. */
export class LimitReached extends Error {
  constructor() {
    super('The monthly AI limit is reached');
    this.name = 'LimitReached';
  }
}

/** The job is turned off in shared-ai (its AI_JOBS_OFF): a choice, not a failure. */
export class JobOff extends Error {
  constructor(job: string) {
    super(`The job ${job} is turned off in shared-ai`);
    this.name = 'JobOff';
  }
}

/** The call reached shared-ai, which spent tokens, but the answer was unusable: the caller still counts the tokens. */
export class SummaryFailed extends Error {
  constructor(
    message: string,
    readonly tokens: number,
  ) {
    super(message);
    this.name = 'SummaryFailed';
  }
}

/**
 * shared-ai could not be used at all: unreachable, too slow, busy, or refusing the token. It says nothing about the
 * story that was asked for, so it must not count against it.
 */
export class ServiceUnavailable extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ServiceUnavailable';
  }
}

export type SharedAi = {
  summarize(input: {
    title: string;
    url: string;
    sources: string[];
  }): Promise<SummaryResult & { tokens: number }>;
};

/**
 * Runs one of this app's jobs in shared-ai (`service-jobs.ts` there), which fixes its model and its monthly dollar cap.
 * `tokens` is an estimate.
 */
export type AskAi = {
  ask(
    job: string,
    prompt: string,
    options: { timeoutMs: number },
  ): Promise<{ text: string; tokens: number }>;
};

const SUMMARY_JOB = 'news-digest-summary';
const TIMEOUT_MS = 90_000;
/** Answers that refuse this one request; every other failed answer is about the service. */
const REFUSED_REQUEST = [400, 413, 422];
const MODEL_LABEL = 'shared-ai';
/** Rough estimate for the budget: Korean and English text average about 3 characters a token. */
const estimateTokens = (text: string) => Math.ceil(text.length / 3);

function summaryPrompt(input: { title: string; url: string; sources: string[] }): string {
  return [
    'Summarize this news item for a Korean developer. Only the title and link are known, so',
    'do not invent facts: say what the title tells and why it may matter.',
    'Answer with one JSON object and nothing else: {"summary": "<three short lines in Korean, separated by \n>", "tags": ["<up to 3 lowercase English tags>"]}',
    `Title: ${input.title}`,
    `Link: ${input.url}`,
    `Sources: ${input.sources.join(', ')}`,
  ].join('\n');
}

/**
 * Reads the answer text out of the event stream: `text` events carry the answer, `limit` and `error` end it. A `done`
 * event with `stopped` marks an answer that was cut off or refused, which is no answer.
 */
export function readEvents(body: string): string {
  let text = '';
  for (const line of body.split('\n')) {
    if (!line.startsWith('data: ')) continue;
    let event: { type?: string; delta?: string; message?: string; stopped?: string };
    try {
      event = JSON.parse(line.slice(6)) as typeof event;
    } catch {
      continue;
    }
    if (event.type === 'text' && event.delta) text += event.delta;
    else if (event.type === 'limit') throw new LimitReached();
    else if (event.type === 'error') throw new Error('shared-ai could not answer');
    else if (event.type === 'done' && event.stopped)
      throw new Error(`shared-ai did not finish the answer (${event.stopped})`);
  }
  return text;
}

/** Pulls `{summary, tags}` out of the answer, which may wrap the JSON in a code fence. Null when it does not fit. */
export function parseSummary(text: string): { summary: string; tags: string[] } | null {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const value = JSON.parse(text.slice(start, end + 1)) as { summary?: unknown; tags?: unknown };
    if (typeof value.summary !== 'string' || value.summary.trim() === '') return null;
    const tags = Array.isArray(value.tags)
      ? value.tags
          .filter((t): t is string => typeof t === 'string')
          .map((t) => clipText(t.toLowerCase(), 30))
          .slice(0, 3)
      : [];
    return { summary: value.summary.trim().slice(0, 600), tags };
  } catch {
    return null;
  }
}

export function createSharedAi(options: {
  baseUrl: string;
  token: string;
  fetchImpl?: Fetch;
}): SharedAi & AskAi {
  const doFetch = options.fetchImpl ?? fetch;
  const base = options.baseUrl.replace(/\/+$/, '');
  const ask: AskAi['ask'] = async (job, prompt, { timeoutMs }) => {
    const unreachable = (error: unknown): never => {
      const reason = error instanceof Error ? error.message : String(error);
      throw new ServiceUnavailable(`shared-ai could not be reached: ${reason}`);
    };
    const response = await doFetch(`${base}/api/service/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${options.token}` },
      body: JSON.stringify({
        messages: [{ role: 'user', content: prompt }],
        context: { app: 'news-digest', page: '/' },
        // Asked by a scheduled job, not for a signed-in user.
        actingUser: 'system',
        job,
      }),
      signal: AbortSignal.timeout(timeoutMs),
    }).catch(unreachable);
    if (!response.ok) {
      const message = `shared-ai answered ${response.status}`;
      if (response.status === 403 && (await response.text().catch(() => '')).includes('"job_off"'))
        throw new JobOff(job);
      throw REFUSED_REQUEST.includes(response.status)
        ? new SummaryFailed(message, 0)
        : new ServiceUnavailable(message);
    }
    const body = await response.text().catch(unreachable);
    let answer: string;
    try {
      answer = readEvents(body);
    } catch (error) {
      if (error instanceof LimitReached) throw error;
      throw new SummaryFailed(
        error instanceof Error ? error.message : String(error),
        estimateTokens(prompt) + estimateTokens(body),
      );
    }
    return { text: answer, tokens: estimateTokens(prompt) + estimateTokens(answer) };
  };
  return {
    ask,
    async summarize(input) {
      const { text, tokens } = await ask(SUMMARY_JOB, summaryPrompt(input), {
        timeoutMs: TIMEOUT_MS,
      });
      const parsed = parseSummary(text);
      if (!parsed) throw new SummaryFailed('shared-ai answered with an unusable summary', tokens);
      return { ...parsed, model: MODEL_LABEL, tokens };
    },
  };
}
