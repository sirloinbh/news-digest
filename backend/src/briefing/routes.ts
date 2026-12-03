import type express from 'express';
import { z } from 'zod/v4';

import type { Db } from '../routes/shared.js';
import { readBriefing } from './store.js';

export const briefingQuery = z.object({
  day: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
});

export function registerBriefingRoutes(app: express.Express, pool: Db) {
  // The latest briefing, or the one of `?day=`; `briefing: null` before the first one is made.
  app.get('/api/briefing', async (req, res) => {
    const { day } = briefingQuery.parse(req.query);
    res.json({ briefing: await readBriefing(pool, day ?? null) });
  });
}
