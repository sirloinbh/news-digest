// The API's operation table (project-standards #679). The document is built by the managed standard/openapi.ts
// from Zod schemas (z.toJSONSchema), so this file holds only what is specific to the app. `npm run openapi -w backend`
// writes docs/openapi.json; a test fails when it is out of date or when the table and the routes differ.
import { briefingQuery } from './briefing/routes.js';
import { deepReadQuery } from './deep-read/routes.js';
import {
  feedQuery,
  readAllAnswer,
  readAllBody,
  stateBody,
  undoReadAllAnswer,
  undoReadAllBody,
} from './feed/routes.js';
import { settingsSchema } from './feed/settings.js';
import { filtersSchema, postingsQuery } from './jobs-postings/routes.js';
import { advisoriesQuery } from './security-feeds/routes.js';
import { buildOpenApi, type Operation } from './standard/openapi.js';

// Every registered route must appear here exactly once (checked in test/openapi.test.ts). Add a request schema with
// `body: ['CreateItem', createItemSchema]` or `query: querySchema`; guarded routes get 401, 413 and 429 by default.
export const operations: Record<string, Operation> = {
  'GET /api/health': {
    summary: 'Check the server and database connection',
    status: [200, 500],
    public: true,
  },
  'GET /api/me': { summary: 'Show the signed-in user', status: [200, 401, 503] },
  'GET /api/briefing': {
    summary:
      'Get the morning briefing of a day (the latest by default): the written brief and the top stories of each topic',
    query: briefingQuery,
    status: [200, 400],
  },
  'GET /api/deep-reads': {
    summary:
      'Get the study notes of a week (the latest by default) and the nearest weeks that have notes',
    query: deepReadQuery,
    status: [200, 400],
  },
  'GET /api/feed': {
    summary:
      'List the hottest stories of a topic (developer, security or economy) with the Korean summary and the read and bookmark state; search, bookmarked and unread filters, 30 per page',
    query: feedQuery,
    status: [200, 400],
  },
  'POST /api/feed/read-all': {
    summary:
      'Mark every unread story that the feed lists for a topic as read, except stories first seen after the list was loaded',
    body: ['ReadAll', readAllBody],
    response: ['ReadAllAnswer', readAllAnswer],
    status: [200, 400],
  },
  'POST /api/feed/read-all/undo': {
    summary: 'Undo one mark-all-as-read: its stories become unread again',
    body: ['UndoReadAll', undoReadAllBody],
    response: ['UndoReadAllAnswer', undoReadAllAnswer],
    status: [200, 400],
  },
  'GET /api/feed-settings': {
    summary: 'Get my stack keywords and muted keywords for the feed',
    status: [200],
  },
  'PUT /api/feed-settings': {
    summary:
      'Replace my stack keywords (a story that mentions one gets a badge and ranks higher) and muted keywords (a story that mentions one is hidden)',
    body: ['FeedSettings', settingsSchema],
    status: [200, 400],
  },
  'PUT /api/feed/:id/state': {
    summary: 'Mark a story read or unread and bookmark or unbookmark it',
    body: ['StoryState', stateBody],
    status: [200, 400, 404],
  },
  'GET /api/economy/indicators': {
    summary:
      'Get the key economy indicators (base rate, KRW per USD, consumer prices) with the latest value and the change from the one before; values are null until the first run with an ECOS key',
    status: [200],
  },
  'GET /api/job-postings': {
    summary:
      'List open or closed job postings, newest first or best match first (at most 200), with the match score',
    query: postingsQuery,
    status: [200, 400],
  },
  'POST /api/job-postings/:id/save': {
    summary:
      'Save a job posting as an application draft in dev-career-portfolio; a posting saved before returns the same application',
    status: [200, 400, 404, 502, 503],
  },
  'GET /api/job-filters': { summary: 'Get the job posting filters', status: [200] },
  'PUT /api/job-filters': {
    summary: 'Replace the job posting filters (keywords, region, years of experience)',
    body: ['JobFilters', filtersSchema],
    status: [200, 400],
  },
  'GET /api/security/advisories': {
    summary:
      'List security advisories, newest first (at most 200), with severity and whether the CVE is exploited',
    query: advisoriesQuery,
    status: [200, 400],
  },
  'GET /api/security/critical': {
    summary:
      'List the open critical or known-exploited findings and alerts of my repos, each with an issue draft (title and body), and when each check last ran',
    status: [200],
  },
  'GET /api/security/alerts': {
    summary:
      'Show the open Dependabot, code scanning, secret scanning and security issue alerts of my repos: totals, by repo, a 30-day trend, the lists the token could not read, and when the check last ran',
    status: [200],
  },
  'GET /api/security/brief': {
    summary:
      'Show the latest private security brief: what to upgrade first; null without an open finding',
    status: [200],
  },
  'GET /api/security/dependencies': {
    summary:
      'List the open vulnerabilities in the installed npm packages of my repos, by repo, most severe first, and when the check last ran',
    status: [200],
  },
  'GET /api/security/news': {
    summary: 'List the newest security news articles (at most 100)',
    status: [200],
  },
  'GET /api/push/config': {
    summary:
      'Tell whether Web Push is set up and give the VAPID public key the browser subscribes with',
    status: [200],
  },
  'PUT /api/push/subscription': {
    summary:
      'Save this browser as a Web Push device (a PushSubscription.toJSON() with an https endpoint)',
    status: [200, 400, 503],
  },
  'DELETE /api/push/subscription': {
    summary: 'Remove a Web Push device by its endpoint ({ endpoint })',
    status: [200, 400],
  },
  'DELETE /api/push/subscriptions': {
    summary: 'Remove every Web Push device of the signed-in user, or every one but `except`',
    status: [200, 400, 401],
  },
  'POST /api/push/test': {
    summary: 'Send a test notification to every subscribed device',
    status: [200, 503],
  },
  'GET /api/jobs/status': {
    summary: 'Get the background job queues, recent and failed jobs, and schedules',
    // 503 also when background jobs are off, still starting, or failed to start.
    status: [200, 503],
  },
};

export const document = buildOpenApi({
  title: 'News Digest API',
  description: 'Dates are YYYY-MM-DD (Asia/Seoul). Every error answer is { error: message }.',
  errorDescription: 'A short message for the user',
  operations,
  statusText: {
    200: 'OK',
    201: 'Created',
    400: 'Invalid input',
    404: 'Not found',
    409: 'Duplicate or conflict',
    401: 'Sign-in required',
    413: 'Request body too large',
    500: 'Server error',
    503: 'Sign-in service unavailable (on /api/jobs/status also: background jobs not running)',
    429: 'Too many requests',
  },
});
