import type express from 'express';
import { z } from 'zod/v4';

import type { Db } from '../routes/shared.js';
import { readSecurityBrief } from '../security-alerts/brief.js';
import { readCheck } from '../security-alerts/checks.js';
import { listCritical } from '../security-alerts/critical.js';
import { readDashboard } from '../security-alerts/store.js';
import { listFindingsByRepo } from '../security-deps/store.js';
import { listAdvisories, listSecurityNews } from './store.js';
import { SEVERITIES } from './types.js';

export const advisoriesQuery = z.object({ severity: z.enum(SEVERITIES).optional() });

export function registerSecurityRoutes(app: express.Express, pool: Db) {
  app.get('/api/security/advisories', async (req, res) => {
    const { severity } = advisoriesQuery.parse(req.query);
    res.json({ advisories: await listAdvisories(pool, severity ?? null) });
  });
  app.get('/api/security/dependencies', async (_req, res) => {
    res.json({
      repos: await listFindingsByRepo(pool),
      check: await readCheck(pool, 'dependencies'),
    });
  });
  app.get('/api/security/critical', async (_req, res) => {
    res.json({
      critical: await listCritical(pool, false),
      checks: {
        dependencies: await readCheck(pool, 'dependencies'),
        alerts: await readCheck(pool, 'alerts'),
      },
    });
  });
  // The private brief (#200): only here, behind the sign-in.
  app.get('/api/security/brief', async (_req, res) => {
    res.json({ brief: await readSecurityBrief(pool) });
  });
  app.get('/api/security/alerts', async (_req, res) => {
    res.json(await readDashboard(pool));
  });
  app.get('/api/security/news', async (_req, res) => {
    res.json({ news: await listSecurityNews(pool) });
  });
}
