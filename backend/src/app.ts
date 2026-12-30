import { meHandler } from '@sirloinbh/auth-client';
import express from 'express';
import type { Pool } from 'pg';
import { types } from 'pg';

import { tools } from './ai-tools.js';
import { registerBriefingRoutes } from './briefing/routes.js';
import { registerDeepReadRoutes } from './deep-read/routes.js';
import { registerEconomyRoutes } from './economy/routes.js';
import { registerFeedRoutes } from './feed/routes.js';
import { registerJobPostingRoutes } from './jobs-postings/routes.js';
import type { ApplicationSaver } from './jobs-postings/save.js';
import { pushLog } from './push.js';
import { registerHealthRoutes } from './routes/health.js';
import { createErrorHandler, notFound, requestLog } from './routes/shared.js';
import { registerSecurityRoutes } from './security-feeds/routes.js';
import { setInt8Parser } from './standard/db.js';
import { apiRateLimit } from './standard/rate-limit.js';
import { registerToolRoutes } from './standard/tools.js';
import { registerPushRoutes, type SendPush, type VapidConfig } from './standard/web-push.js';

// BIGINT ids come back as numbers, and a value above 2^53 throws (ADR-0025, docs/conventions/pg-ids-and-rows.md).
setInt8Parser(types);
// DATE columns stay `YYYY-MM-DD` strings instead of being shifted through JS Date.
types.setTypeParser(1082, (value) => value);

// Feature routes live in routes/<feature>.ts as register<Feature>Routes(app, pool) and are added
// here. Each new route also needs an entry in openapi.ts (`npm run openapi -w backend`).
export function createApp(
  pool: Pool,
  options: {
    auth?: express.RequestHandler;
    jobsStatus?: express.RequestHandler;
    applicationSaver?: ApplicationSaver;
    /** shared-ai's Ed25519 public key; the AI tools at /internal/tools are served only when it is set. */
    toolsPublicKey?: string;
    /** Web Push (#42). Without VAPID keys the push routes say it is off. */
    push?: { vapid?: VapidConfig; send?: SendPush };
  } = {},
) {
  const app = express();
  app.disable('x-powered-by');
  // First, so every request, a 401 from the sign-in included, gets a request ID and one log line (#552).
  app.use(requestLog);
  // Middleware order (#678): request log, rate limit, body parser, sign-in, routes, notFound, errorHandler.
  // The limit counts each client IP (trust proxy 1 + X-Forwarded-For from nginx), so it sits before any work.
  apiRateLimit(app);
  app.use(express.json({ limit: '256kb' }));
  // The shared sign-in (ADR-0015) guards every /api route except /api/health, before any route registers.
  if (options.auth) app.use('/api', options.auth);
  app.get('/api/me', meHandler);
  registerHealthRoutes(app, pool);
  registerFeedRoutes(app, pool);
  registerBriefingRoutes(app, pool);
  registerDeepReadRoutes(app, pool);
  registerEconomyRoutes(app, pool);
  registerJobPostingRoutes(app, pool, options.applicationSaver);
  registerSecurityRoutes(app, pool);
  registerPushRoutes(app, {
    db: pool,
    vapid: options.push?.vapid,
    send: options.push?.send,
    log: pushLog,
  });
  // The AI tools are called by shared-ai over the private network, outside /api and the sign-in (docs/ai-tools.md).
  registerToolRoutes(app, {
    app: 'news-digest',
    tools,
    pool,
    publicKey: options.toolsPublicKey,
    requireBinding: true,
  });
  // Job queues, recent runs and dead letters, behind the sign-in above (ADR-0018).
  if (options.jobsStatus) app.get('/api/jobs/status', options.jobsStatus);
  app.use('/api', notFound);
  app.use(createErrorHandler({ fields: true })); // fields: a validation 400 also lists the invalid fields by path (#674)
  return app;
}
