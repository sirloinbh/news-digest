import type express from 'express';
import { z } from 'zod/v4';

import { clipText } from '../collect/text.js';
import type { Db } from '../routes/shared.js';
import { HttpError, parseId } from '../standard/http.js';
import type { ApplicationSaver } from './save.js';
import { listPostings, markSaved, readFilters, readPosting, saveFilters } from './store.js';

export const filtersSchema = z.object({
  keywords: z.array(z.string().trim().min(1).max(40)).max(5),
  region: z.string().trim().min(1).max(40).nullable(),
  experienceYears: z.number().int().min(0).max(40).nullable(),
});

export const postingsQuery = z.object({
  state: z.enum(['open', 'closed']).default('open'),
  sort: z.enum(['new', 'match']).default('new'),
});

export function registerJobPostingRoutes(app: express.Express, pool: Db, saver?: ApplicationSaver) {
  app.get('/api/job-postings', async (req, res) => {
    const { state, sort } = postingsQuery.parse(req.query);
    res.json({ postings: await listPostings(pool, state, sort) });
  });
  // Saves a posting as an application draft in dev-career-portfolio (#19). A posting saved before answers with the
  // same application and nothing is sent again.
  app.post('/api/job-postings/:id/save', async (req, res) => {
    const posting = await readPosting(pool, parseId(req.params.id, 'posting'));
    if (!posting) throw new HttpError(404, 'Posting not found');
    if (posting.savedApplicationId !== null)
      return void res.json({ applicationId: posting.savedApplicationId, duplicate: true });
    if (!saver)
      throw new HttpError(503, 'Saving needs the shared-ai service token, which is not set yet');
    // shared-ai refuses a user who may not use it, so the draft is never written as somebody else.
    const { user } = req as express.Request & { user?: { id: string } };
    const saved = await saver.save(
      {
        companyName: clipText(posting.company, 100),
        position: clipText(posting.title, 100),
        postingUrl: posting.url,
        deadline: posting.deadline,
      },
      user?.id,
    );
    await markSaved(pool, posting.id, saved.applicationId);
    res.json(saved);
  });
  app.get('/api/job-filters', async (_req, res) => {
    res.json(await readFilters(pool));
  });
  app.put('/api/job-filters', async (req, res) => {
    const filters = filtersSchema.parse(req.body);
    res.json(await saveFilters(pool, { ...filters, keywords: [...new Set(filters.keywords)] }));
  });
}
