import type express from 'express';

import type { Db } from '../routes/shared.js';
import { readIndicators } from './store.js';

export function registerEconomyRoutes(app: express.Express, pool: Db) {
  // The key indicators for the Economy tab; values are null until the first run has a key.
  app.get('/api/economy/indicators', async (_req, res) => {
    res.json({ indicators: await readIndicators(pool) });
  });
}
