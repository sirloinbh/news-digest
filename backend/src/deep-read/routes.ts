import type express from 'express';
import { z } from 'zod/v4';

import type { Db } from '../routes/shared.js';
import { readWeek } from './store.js';

export const deepReadQuery = z.object({ week: z.iso.date().optional() });

export function registerDeepReadRoutes(app: express.Express, pool: Db) {
  // The study notes of the latest week, or of the week that holds `?week=`; `deepRead: null` when it has none.
  app.get('/api/deep-reads', async (req, res) => {
    const { week } = deepReadQuery.parse(req.query);
    res.json({ deepRead: await readWeek(pool, week ?? null) });
  });
}
