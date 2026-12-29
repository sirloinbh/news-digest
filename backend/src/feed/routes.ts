import type express from 'express';
import { z } from 'zod/v4';

import type { Db } from '../routes/shared.js';
import { readSettings, saveSettings, settingsSchema } from './settings.js';
import { feedClock, listFeed, markAllRead, setStoryState, undoMarkAllRead } from './store.js';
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

export const readAllBody = z.object({
  topic: z.enum(TOPICS),
  /** The `loadedAt` of the list on screen: stories first seen later stay unread. */
  loadedAt: z.iso.datetime({ message: 'Send the loadedAt of the feed list' }),
});
export const readAllAnswer = z.object({
  count: z.number().int(),
  /** Send it to the undo route; null when no story was unread. */
  readAt: z.iso.datetime().nullable(),
});
export const undoReadAllBody = z.object({
  readAt: z.iso.datetime({ message: 'Send the readAt of the change to undo' }),
});
export const undoReadAllAnswer = z.object({ count: z.number().int() });

export function registerFeedRoutes(app: express.Express, pool: Db) {
  app.get('/api/feed', async (req, res) => {
    const query = feedQuery.parse(req.query);
    const loadedAt = await feedClock(pool);
    res.json({ items: await listFeed(pool, query), loadedAt });
  });
  app.post('/api/feed/read-all', async (req, res) => {
    const { topic, loadedAt } = readAllBody.parse(req.body);
    res.json(await markAllRead(pool, topic, loadedAt));
  });
  app.post('/api/feed/read-all/undo', async (req, res) => {
    res.json(await undoMarkAllRead(pool, undoReadAllBody.parse(req.body).readAt));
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
