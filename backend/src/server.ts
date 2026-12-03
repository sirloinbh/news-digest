import { Pool } from 'pg';
import { PgBoss } from 'pg-boss';

import { createSharedAi } from './ai/shared-ai.js';
import { summaryQueue } from './ai/summaries.js';
import { createApp } from './app.js';
import { createHttp } from './collect/http.js';
import { ADAPTERS } from './collect/index.js';
import { collectQueue } from './collect/queue.js';
import { backgroundJobs, shutdownOnce } from './runtime.js';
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
const server = createApp(pool, { auth, jobsStatus: jobs.status }).listen(port, host, () =>
  console.log(`API http://${host}:${port}`),
);
// Jobs start after the API listens; a start-up failure is logged and the API keeps serving, and a failed start is
// retried with a new PgBoss a few times (runtime.ts). Every source has its own queue and cron (collect/queue.ts).
const http = createHttp();
// Summaries go through shared-ai with this app's service token. Without both values the summary job is off and the
// feed shows original titles (#5). The daily budget is in estimated tokens.
const aiUrl = process.env.SHARED_AI_URL;
const aiToken = process.env.SHARED_AI_SERVICE_TOKEN;
const summaries =
  aiUrl && aiToken
    ? [
        summaryQueue(pool, createSharedAi({ baseUrl: aiUrl, token: aiToken }), {
          dailyTokens: Number(process.env.NEWS_AI_DAILY_TOKENS) || 60000,
          log: logJob,
        }),
      ]
    : [];
void jobs.start(
  () => new PgBoss(jobBossOptions(databaseUrl)),
  (boss) =>
    startJobs(
      boss,
      [...ADAPTERS.map((adapter) => collectQueue(pool, adapter, http, logJob)), ...summaries],
      { mode },
    ),
);
const shutdown = shutdownOnce(server, jobs, pool);
process.on('SIGTERM', () => void shutdown());
process.on('SIGINT', () => void shutdown());
