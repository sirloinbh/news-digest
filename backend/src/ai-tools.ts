import { z } from 'zod/v4';

import { topStories } from './briefing/store.js';
import type { Db } from './routes/shared.js';
import { defineTool } from './standard/tools.js';

// The AI tools of the app (ADR-0017, docs/ai-tools.md in project-standards). Read-only: the home page of the apps
// (project-standards #1312) asks every app for `today_summary`.
export const tools = [
  defineTool({
    name: 'today_summary',
    description:
      'The top stories of today for each topic (developer, security, economy), with a short Korean summary when there is one.',
    input: z.object({}),
    access: 'read',
    action: 'read',
    entity: 'story',
    run: async (_input, { db }: { db: Db }) => ({ result: { topics: await topStories(db) } }),
  }),
];
