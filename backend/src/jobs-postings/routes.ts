import type express from 'express';
import { z } from 'zod/v4';

import type { Db } from '../routes/shared.js';
import { listPostings, readFilters, saveFilters } from './store.js';

export const filtersSchema = z.object({
  keywords: z.array(z.string().trim().min(1).max(40)).max(5),
  region: z.string().trim().min(1).max(40).nullable(),
  experienceYears: z.number().int().min(0).max(40).nullable(),
});

export const postingsQuery = z.object({
  state: z.enum(['open', 'closed']).default('open'),
  sort: z.enum(['new', 'match']).default('new'),
});

export function registerJobPostingRoutes(app: express.Express, pool: Db) {
  app.get('/api/job-postings', async (req, res) => {
    const { state, sort } = postingsQuery.parse(req.query);
    res.json({ postings: await listPostings(pool, state, sort) });
  });
  app.get('/api/job-filters', async (_req, res) => {
    res.json(await readFilters(pool));
  });
  app.put('/api/job-filters', async (req, res) => {
    const filters = filtersSchema.parse(req.body);
    res.json(await saveFilters(pool, { ...filters, keywords: [...new Set(filters.keywords)] }));
  });
}
