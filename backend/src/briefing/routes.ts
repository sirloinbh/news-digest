import type express from 'express';
import { z } from 'zod/v4';

import { readBrief } from '../ai/morning-brief.js';
import type { Db } from '../routes/shared.js';
import { readBriefing } from './store.js';

export const briefingQuery = z.object({
  day: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
});

export function registerBriefingRoutes(app: express.Express, pool: Db) {
  // The latest briefing, or the one of `?day=`; `briefing: null` before the first one is made. `brief` is the written
  // page of that day (#199), null when there is none.
  app.get('/api/briefing', async (req, res) => {
    const { day } = briefingQuery.parse(req.query);
    const briefing = await readBriefing(pool, day ?? null);
    res.json({
      briefing: briefing && { ...briefing, brief: await readBrief(pool, briefing.day) },
    });
  });
}
