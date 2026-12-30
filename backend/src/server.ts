import { Pool } from 'pg';
import { PgBoss } from 'pg-boss';

import { briefQueue } from './ai/morning-brief.js';
import { createSharedAi } from './ai/shared-ai.js';
import { summaryQueue } from './ai/summaries.js';
import { createApp } from './app.js';
import { briefingQueue } from './briefing/queue.js';
import { createHttp } from './collect/http.js';
import { ADAPTERS } from './collect/index.js';
import { pruneQueue } from './collect/prune.js';
import { collectQueue } from './collect/queue.js';
import { dartDisclosures } from './collect/sources/dart.js';
import { naverNews } from './collect/sources/economy-news.js';
import { createStarHistory, githubRising } from './collect/sources/github-rising.js';
import { deepReadQueue } from './deep-read/job.js';
import { createHoldingsClient, holdingsQueue } from './economy/holdings.js';
import { indicatorQueue } from './economy/queue.js';
import { createCareerClient } from './jobs-postings/career.js';
import { POSTING_ADAPTERS } from './jobs-postings/index.js';
import { matchQueue } from './jobs-postings/match-queue.js';
import { postingQueue } from './jobs-postings/queue.js';
import { createApplicationSaver } from './jobs-postings/save.js';
import {
  briefingNotifier,
  createPush,
  criticalNotifier,
  highMatchNotifier,
  pushLog,
  retriedPushLog,
} from './push.js';
import { ownerPush } from './push-owner.js';
import { backgroundJobs, shutdownOnce } from './runtime.js';
import { securityBriefQueue } from './security-alerts/brief.js';
import { criticalQueue } from './security-alerts/critical.js';
import { createAlertReader } from './security-alerts/github.js';
import { alertQueue } from './security-alerts/queue.js';
import { createGithubReader, createOsvClient } from './security-deps/clients.js';
import { dependencyQueue, reposFromEnv } from './security-deps/queue.js';
import { ADVISORY_ADAPTERS } from './security-feeds/index.js';
import { advisoryQueue } from './security-feeds/queue.js';
import { listenHost, sharedAuth } from './standard/auth.js';
import { createPool } from './standard/db.js';
import { jobBossOptions, jobsModeFromEnv, logJob, startJobs } from './standard/jobs.js';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL is required');
// createPool adds the error listeners: a lost connection, idle or inside a transaction, is logged, not a crash.
const pool = createPool(new Pool({ connectionString: databaseUrl }));
const port = Number(process.env.PORT ?? 3114);
// The shared sign-in: open without AUTH_INTERNAL_URL only in explicit local mode (#667), which also keeps the
// listener on 127.0.0.1 (listenHost) so another machine on the network cannot reach the open API.
const auth = sharedAuth();
// Without the shared sign-in this is a local or test server (the e2e API, a dev run): it fetches no outside feeds
// unless JOBS_MODE says so, so CI makes no network calls. On the server the sign-in is on and the jobs run.
const mode = process.env.JOBS_MODE || auth ? jobsModeFromEnv() : 'off';
const jobs = backgroundJobs(mode);
const host = listenHost(auth !== undefined);
// Saving a posting as an application uses the same shared-ai service token (a user step), and the token's entry must
// name the write tool dev_career_portfolio__create_application (shared-ai#59). Without a token the Save route answers 503.
const applicationSaver = process.env.AI_SERVICE_TOKEN
  ? createApplicationSaver({
      url: process.env.AI_SERVICE_URL || 'http://shared-ai-api:3111',
      token: process.env.AI_SERVICE_TOKEN,
    })
  : undefined;
// Web Push (#42) needs the three VAPID values (a user step); without them push is off and the jobs mark nothing.
const push = createPush();
const jobPush = ownerPush(push, process.env.OWNER_USER_ID);
const server = createApp(pool, {
  auth,
  push,
  jobsStatus: jobs.status,
  applicationSaver,
  toolsPublicKey: process.env.AI_TOOLS_PUBLIC_KEY,
}).listen(port, host, () => console.log(`API http://${host}:${port}`));
// Jobs start after the API listens; a start-up failure is logged and the API keeps serving, and a failed start is
// retried with a new PgBoss a few times (runtime.ts). Every source has its own queue and cron (collect/queue.ts).
const http = createHttp();
// Summaries go through shared-ai with this app's service token (AI_SERVICE_URL and AI_SERVICE_TOKEN, the same pair the
// match run and the save route use). Without the token the summary job is off and the feed shows original titles (#5).
// The daily budget is in estimated tokens. The morning brief (#199), the security brief (#200) and the weekly deep
// read (#198) go the same way.
const aiUrl = process.env.AI_SERVICE_URL || 'http://shared-ai-api:3111';
const aiToken = process.env.AI_SERVICE_TOKEN;
const sharedAi = aiUrl && aiToken ? createSharedAi({ baseUrl: aiUrl, token: aiToken }) : undefined;
const aiQueues = sharedAi
  ? [
      briefQueue(pool, sharedAi, logJob),
      deepReadQueue(pool, sharedAi, http, logJob),
      securityBriefQueue(pool, sharedAi, logJob),
      summaryQueue(pool, sharedAi, {
        dailyTokens: Number(process.env.NEWS_AI_DAILY_TOKENS) || 60000,
        log: logJob,
      }),
    ]
  : [];
// The owner's skills come from dev-career-portfolio through shared-ai's service API. Without the service token (a user
// step) there is no client and the match run only logs that it skipped.
// Reading the lockfiles of my private repos needs a GitHub token with read access (a user step); without it the daily
// dependency check only logs that it skipped.
const github = process.env.GITHUB_SECURITY_TOKEN
  ? createGithubReader({ token: process.env.GITHUB_SECURITY_TOKEN })
  : undefined;
const alertReader = process.env.GITHUB_SECURITY_TOKEN
  ? createAlertReader({ token: process.env.GITHUB_SECURITY_TOKEN })
  : undefined;
const career = process.env.AI_SERVICE_TOKEN
  ? createCareerClient({
      url: process.env.AI_SERVICE_URL || 'http://shared-ai-api:3111',
      token: process.env.AI_SERVICE_TOKEN,
    })
  : undefined;
// Naver's news search needs the app's own Client-Id and Secret (a user step, SSM /sirloinbh/shared/naver-client-*). Without
// both there is no Naver collector; the Hankyung and Maeil feeds need no key.
const naverAdapters =
  process.env.NAVER_CLIENT_ID && process.env.NAVER_CLIENT_SECRET
    ? [
        naverNews({
          clientId: process.env.NAVER_CLIENT_ID,
          clientSecret: process.env.NAVER_CLIENT_SECRET,
        }),
      ]
    : [];
// DART needs a personal key (a user step); without it there is no disclosure collector. ECOS needs its key for the
// indicator job, which only logs that it skipped without one.
const dartAdapters = process.env.DART_API_KEY ? [dartDisclosures(process.env.DART_API_KEY)] : [];
// The holdings I have in mock-trading come through the same shared-ai service token (read tool, #31); without it
// there are no holdings and no badge.
const holdings = process.env.AI_SERVICE_TOKEN
  ? createHoldingsClient({
      url: process.env.AI_SERVICE_URL || 'http://shared-ai-api:3111',
      token: process.env.AI_SERVICE_TOKEN,
    })
  : undefined;
void jobs.start(
  () => new PgBoss(jobBossOptions(databaseUrl)),
  (boss) =>
    startJobs(
      boss,
      [
        ...[...ADAPTERS, ...naverAdapters, ...dartAdapters].map((adapter) =>
          collectQueue(pool, adapter, http, logJob),
        ),
        // Needs the database for the star history, so it is built here and not in the static adapter list.
        collectQueue(
          pool,
          githubRising({
            token: process.env.GITHUB_SEARCH_TOKEN || undefined,
            history: createStarHistory(pool),
          }),
          http,
          logJob,
        ),
        pruneQueue(pool, logJob),
        ...POSTING_ADAPTERS.map((adapter) => postingQueue(pool, adapter, http, logJob)),
        matchQueue(
          pool,
          career,
          logJob,
          jobPush && highMatchNotifier(pool, jobPush.ownerUserId, jobPush.send, pushLog),
        ),
        dependencyQueue(
          pool,
          github,
          createOsvClient(),
          reposFromEnv(process.env.SECURITY_REPOS),
          logJob,
        ),
        criticalQueue(
          pool,
          logJob,
          jobPush && criticalNotifier(pool, jobPush.ownerUserId, jobPush.send, pushLog),
        ),
        alertQueue(pool, alertReader, reposFromEnv(process.env.SECURITY_REPOS), logJob),
        ...ADVISORY_ADAPTERS.map((adapter) => advisoryQueue(pool, adapter, http, logJob)),
        holdingsQueue(pool, holdings, logJob),
        indicatorQueue(pool, process.env.ECOS_API_KEY, http, logJob),
        ...aiQueues,
        // Without VAPID keys the briefing is only stored and shown on its page.
        briefingQueue(pool, logJob, {
          cron: process.env.BRIEFING_CRON,
          notify:
            jobPush && briefingNotifier(pool, jobPush.ownerUserId, jobPush.send, retriedPushLog),
        }),
      ],
      { mode },
    ),
);
const shutdown = shutdownOnce(server, jobs, pool);
process.on('SIGTERM', () => void shutdown());
process.on('SIGINT', () => void shutdown());
