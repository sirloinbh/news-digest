import type express from 'express';
import { z } from 'zod/v4';

import type { Db } from '../routes/shared.js';
import { readSettings, saveSettings, settingsSchema } from './settings.js';
import { listFeed, setStoryState } from './store.js';
import { TOPICS } from './topics.js';

const flag = z.enum(['true', 'false']).transform((value) => value === 'true');

export const feedQuery = z.object({
  topic: z.enum(TOPICS).default('dev'),
  q: z.string().trim().max(80).default(''),
  bookmarked: flag.default(false),
  unread: flag.default(false),
  limit: z.coerce.number().int().min(1).max(100).default(30),
  offset: z.coerce.number().int().min(0).max(10_000).default(0),
});

export const stateBody = z
  .object({ read: z.boolean().optional(), bookmarked: z.boolean().optional() })
  .refine((value) => value.read !== undefined || value.bookmarked !== undefined, {
    message: 'Send read, bookmarked or both',
  });

export function registerFeedRoutes(app: express.Express, pool: Db) {
  app.get('/api/feed', async (req, res) => {
    res.json({ items: await listFeed(pool, feedQuery.parse(req.query)) });
  });
  app.get('/api/feed-settings', async (_req, res) => {
    res.json(await readSettings(pool));
  });
  app.put('/api/feed-settings', async (req, res) => {
    res.json(await saveSettings(pool, settingsSchema.parse(req.body)));
  });
  app.put('/api/feed/:id/state', async (req, res) => {
    const id = z.coerce.number().int().positive().parse(req.params.id);
    const found = await setStoryState(pool, id, stateBody.parse(req.body));
    if (!found) {
      res.status(404).json({ error: 'Story not found' });
      return;
    }
    res.json({ ok: true });
  });
}
