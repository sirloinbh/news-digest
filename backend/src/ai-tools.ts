import { z } from 'zod/v4';

import { listFeed } from './feed/store.js';
import { TOPICS } from './feed/topics.js';
import { listPostings } from './jobs-postings/store.js';
import type { Db } from './routes/shared.js';
import { readDashboard } from './security-alerts/store.js';
import { defineTool } from './standard/tools.js';
import { todaySummary } from './today-summary.js';

// The AI tools of the app (ADR-0017, docs/ai-tools.md in project-standards). Read-only: shared-ai's AI shell reads the
// stories, job postings and security alerts, and the home page of the apps (project-standards #1312) asks every app
// for `today_summary`.
export const tools = [
  defineTool({
    name: 'list_top_stories',
    description:
      'List the hottest stories of one topic (developer, security or economy) with the Korean summary, source names and whether it is about my stack. Optional search over titles and summaries.',
    input: z.object({
      topic: z.enum(TOPICS).default('dev'),
      q: z.string().trim().max(80).default(''),
      limit: z.number().int().min(1).max(30).default(10),
    }),
    access: 'read',
    action: 'read',
    entity: 'story',
    run: async ({ topic, q, limit }, { db }: { db: Db }) => ({
      result: {
        stories: await listFeed(db, {
          topic,
          q,
          bookmarked: false,
          unread: false,
          limit,
          offset: 0,
          forAi: true,
        }),
      },
    }),
  }),
  defineTool({
    name: 'list_job_postings',
    description:
      'List job postings, newest first or best match first, with the match score against my skills. At most 30.',
    input: z.object({
      state: z.enum(['open', 'closed']).default('open'),
      sort: z.enum(['new', 'match']).default('new'),
      limit: z.number().int().min(1).max(30).default(10),
    }),
    access: 'read',
    action: 'read',
    entity: 'job_posting',
    run: async ({ state, sort, limit }, { db }: { db: Db }) => ({
      result: { postings: (await listPostings(db, state, sort)).slice(0, limit) },
    }),
  }),
  defineTool({
    name: 'list_security_alerts',
    description:
      'The open Dependabot, code scanning, secret scanning and security issue alerts of my repos: totals, by repo, a 30-day trend, and the lists that could not be read (their alerts are unknown).',
    input: z.object({}),
    access: 'read',
    action: 'read',
    entity: 'security_alert',
    run: async (_input, { db }: { db: Db }) => ({ result: await readDashboard(db) }),
  }),
  defineTool({
    name: 'today_summary',
    description:
      "Today's figures of this app (Asia/Seoul date): a headline and up to 4 label/value pairs. Counts only; list_top_stories has the stories.",
    input: z.object({ date: z.iso.date().optional() }),
    access: 'read',
    action: 'read',
    entity: 'summary',
    run: async ({ date }, { db }: { db: Db }) => ({
      result: await todaySummary(db, date ?? null),
    }),
  }),
];
