import assert from 'node:assert/strict';
import test from 'node:test';

import {
  createCareerClient,
  type Profile,
  yearsOfExperience,
} from '../src/jobs-postings/career.js';
import { scorePosting } from '../src/jobs-postings/match.js';
import { matchQueue } from '../src/jobs-postings/match-queue.js';
import { HttpError } from '../src/standard/http.js';
import { NonRetryable } from '../src/standard/jobs.js';

// Match scores against the owner's skills (#18). Every shared-ai answer here is a made-up fixture.

const profile: Profile = {
  skills: [
    { name: 'TypeScript', proficiency: 5 },
    { name: 'Node.js', proficiency: 4 },
    { name: 'Go', proficiency: 2 },
    { name: 'Rust', proficiency: 1 },
  ],
  years: 4,
};
const posting = (over: Partial<Parameters<typeof scorePosting>[0]> = {}) => ({
  title: 'Backend developer',
  tags: [],
  experienceMin: null,
  ...over,
});

test('a posting earns points for each of my skills it names, by proficiency', () => {
  const result = scorePosting(
    posting({ title: 'Senior TypeScript developer', tags: ['nodejs', 'aws'] }),
    profile,
  );
  assert.deepEqual(result.skills, ['typescript', 'node']);
  assert.equal(result.score, 100); // (5 + 4) * 15 = 135, capped at 100
  assert.equal(scorePosting(posting({ tags: ['rust'] }), profile).score, 15);
  assert.deepEqual(scorePosting(posting(), profile), { score: 0, skills: [] });
});

test('a skill name matches whole words only, so Go is not Google or MongoDB', () => {
  assert.equal(
    scorePosting(posting({ title: 'Google Cloud engineer', tags: ['mongodb'] }), profile).score,
    0,
  );
  assert.deepEqual(scorePosting(posting({ title: 'Engineer (Go, Kubernetes)' }), profile).skills, [
    'go',
  ]);
  assert.deepEqual(scorePosting(posting({ title: 'Node.js engineer' }), profile).skills, ['node']);
});

test('Node.js, React.js and Next.js do not count as JavaScript, and a js or ts of its own does', () => {
  const mine: Profile = {
    skills: [
      { name: 'Node.js', proficiency: 3 },
      { name: 'JavaScript', proficiency: 3 },
      { name: 'TypeScript', proficiency: 2 },
    ],
    years: null,
  };
  const skills = (title: string, tags: string[] = []) =>
    scorePosting(posting({ title, tags }), mine).skills;
  assert.deepEqual(scorePosting(posting({ title: 'Node.js engineer' }), mine), {
    score: 45,
    skills: ['node'],
  });
  assert.deepEqual(skills('React.js and Next.js developer', ['vue.js']), []);
  assert.deepEqual(skills('Frontend (JS/TS)'), ['javascript', 'typescript']);
  assert.deepEqual(skills('Node.js, JS'), ['node', 'javascript']);
  assert.deepEqual(skills('Developer', ['js']), ['javascript']);
});

test('asking for more years than I have lowers the score, with a limit', () => {
  const base = posting({ tags: ['typescript'] }); // 75 points
  assert.equal(scorePosting({ ...base, experienceMin: 4 }, profile).score, 75);
  assert.equal(scorePosting({ ...base, experienceMin: 5 }, profile).score, 60);
  assert.equal(scorePosting({ ...base, experienceMin: 20 }, profile).score, 30);
  assert.equal(scorePosting({ ...base, experienceMin: 20 }, { ...profile, years: null }).score, 75);
});

test('yearsOfExperience counts overlaps once and an open career up to today', () => {
  const today = new Date('2026-12-03');
  assert.equal(
    yearsOfExperience(
      [
        { startDate: '2020-01-01', endDate: '2022-01-01' },
        { startDate: '2021-01-01', endDate: '2023-01-01' },
        { startDate: '2025-01-01', endDate: null },
      ],
      today,
    ),
    4,
  );
  assert.equal(yearsOfExperience([{ startDate: 'not a date' }], today), 0);
});

const answer = (result: unknown) => new Response(JSON.stringify({ result }), { status: 200 });

test('the career client calls the two tools with the bearer token and accepts both answer shapes', async () => {
  const calls: { url: string; auth: string | null; body: string }[] = [];
  const client = createCareerClient({
    url: 'http://shared-ai-api:3111/',
    token: 'SECRET',
    fetchImpl: (async (url: string, init?: RequestInit) => {
      calls.push({
        url,
        auth: new Headers(init?.headers).get('authorization'),
        body: String(init?.body),
      });
      return url.endsWith('list_skills')
        ? answer({ result: [{ name: 'TypeScript', proficiency: 5, category: 'Language' }] })
        : answer([{ startDate: '2022-01-01', endDate: '2024-01-01' }]);
    }) as typeof fetch,
  });
  const result = await client.profile(new Date('2026-12-03'));
  assert.deepEqual(result, { skills: [{ name: 'TypeScript', proficiency: 5 }], years: 2 });
  assert.equal(
    calls[0].url,
    'http://shared-ai-api:3111/api/service/tools/dev_career_portfolio__list_skills',
  );
  assert.equal(calls[0].auth, 'Bearer SECRET');
  assert.deepEqual(JSON.parse(calls[0].body), { input: { limit: 200 }, actingUser: 'system' });
});

test('years are skipped when the careers cannot be read, but a skills failure is an error', async () => {
  const partial = createCareerClient({
    url: 'http://x',
    token: 't',
    fetchImpl: (async (url: string) =>
      url.endsWith('list_skills')
        ? answer([{ name: 'Go', proficiency: 3 }])
        : new Response('no', { status: 500 })) as typeof fetch,
  });
  assert.deepEqual(await partial.profile(), {
    skills: [{ name: 'Go', proficiency: 3 }],
    years: null,
  });
  const broken = createCareerClient({
    url: 'http://x',
    token: 't',
    fetchImpl: (async () => new Response('no', { status: 403 })) as typeof fetch,
  });
  await assert.rejects(
    broken.profile(),
    (error) => error instanceof HttpError && error.status === 403,
  );
});

function fakeDb(
  open: { id: number; title: string; tags: string[]; experience_min: number | null }[],
  high: unknown[],
) {
  const saved: unknown[][] = [];
  const marked: unknown[][] = [];
  return {
    saved,
    marked,
    db: {
      query: (text: string, params?: unknown[]) => {
        if (text.includes('FROM job_postings WHERE closed_at IS NULL ORDER BY id'))
          return Promise.resolve({ rows: open });
        if (text.startsWith('UPDATE job_postings p'))
          saved.push(JSON.parse(String(params?.[0])) as unknown[]);
        if (text.includes('notified_at = now()')) marked.push(params ?? []);
        if (text.includes('notified_at IS NULL')) return Promise.resolve({ rows: high });
        return Promise.resolve({ rows: [], rowCount: 0 });
      },
    },
  };
}
const job = { id: '1', queue: 'q', attempt: 1, requestId: null };
const quiet = () => undefined;
const client = { profile: () => Promise.resolve(profile) };

test('without the service token the match run does nothing', async () => {
  const { db, saved } = fakeDb([], []);
  assert.deepEqual(await matchQueue(db as never, undefined, quiet).handler({}, job), {
    skipped: 'no career client',
  });
  assert.equal(saved.length, 0);
});

test('the match run scores open postings and marks only the pushes that were delivered', async () => {
  const { db, saved, marked } = fakeDb(
    [
      { id: 1, title: 'TypeScript and Node.js developer', tags: [], experience_min: null },
      { id: 2, title: 'Accountant', tags: [], experience_min: null },
    ],
    [
      {
        id: 1,
        title: 'TypeScript and Node.js developer',
        company: 'Acme',
        url: 'https://x',
        score: 100,
      },
      { id: 9, title: 'Other', company: 'Beta', url: 'https://y', score: 90 },
    ],
  );
  const queue = matchQueue(db as never, client, quiet, async () => [1]);
  assert.deepEqual(await queue.handler({}, job), { scored: 2, high: 2, pushed: 1 });
  assert.deepEqual(saved[0], [
    { id: 1, score: 100, skills: ['typescript', 'node'] },
    { id: 2, score: 0, skills: [] },
  ]);
  assert.deepEqual(marked[0], [[1]]);
});

test('without a push channel high matches stay unnotified', async () => {
  const { db, marked } = fakeDb(
    [],
    [{ id: 1, title: 't', company: 'c', url: 'https://x', score: 90 }],
  );
  assert.deepEqual(await matchQueue(db as never, client, quiet).handler({}, job), {
    scored: 0,
    high: 1,
    pushed: 0,
  });
  assert.equal(marked.length, 0);
});

test('a 4xx from shared-ai ends the match job at once, and a 5xx stays retryable', async () => {
  const { db } = fakeDb([], []);
  const failing = (status: number) => ({
    profile: () => Promise.reject(new HttpError(status, 'shared-ai answered')),
  });
  await assert.rejects(matchQueue(db as never, failing(401), quiet).handler({}, job), NonRetryable);
  await assert.rejects(
    matchQueue(db as never, failing(503), quiet).handler({}, job),
    (error) => error instanceof HttpError && !(error instanceof NonRetryable),
  );
});
