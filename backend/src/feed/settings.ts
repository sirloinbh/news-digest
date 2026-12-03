import { z } from 'zod/v4';

import type { Db } from '../routes/shared.js';

// The owner's stack keywords (a story that mentions one gets a badge and ranks higher) and muted keywords (a story
// that mentions one is hidden, except in the bookmarked view). A keyword is plain text: letters, digits, spaces and
// . + # _ / - only, so it can be turned into a regular expression safely.

const keyword = z
  .string()
  .trim()
  .min(1)
  .max(40)
  .regex(/^[\p{L}\p{N} .+#_/-]+$/u, 'Use letters, digits, spaces and . + # _ / - only');

const keywords = z
  .array(keyword)
  .max(30)
  .transform((list) => [...new Map(list.map((word) => [word.toLowerCase(), word])).values()]);

export const settingsSchema = z.object({ stack: keywords, muted: keywords });
export type FeedSettings = z.infer<typeof settingsSchema>;

export async function readSettings(db: Db): Promise<FeedSettings> {
  const result = await db.query<{ stack: string[]; muted: string[] }>(
    'SELECT stack, muted FROM feed_settings WHERE id',
  );
  return { stack: result.rows[0]?.stack ?? [], muted: result.rows[0]?.muted ?? [] };
}

export async function saveSettings(db: Db, settings: FeedSettings): Promise<FeedSettings> {
  await db.query(
    `INSERT INTO feed_settings (id, stack, muted) VALUES (TRUE, $1, $2)
     ON CONFLICT (id) DO UPDATE SET stack = EXCLUDED.stack, muted = EXCLUDED.muted, updated_at = now()`,
    [JSON.stringify(settings.stack), JSON.stringify(settings.muted)],
  );
  return readSettings(db);
}

const escape = (word: string) => word.replace(/[.*+?^${}()|[\]\\/#-]/g, '\\$&');

/**
 * A PostgreSQL regular expression (for `~*`) that matches any keyword, or null for an empty list. A plain keyword
 * (ASCII) must stand alone as a word, so `react` matches "React 20" and "react-router" but not "reactor"; a keyword
 * with Korean or other non-ASCII letters matches anywhere in the text, because Korean particles stick to the word.
 */
export function keywordPattern(words: readonly string[]): string | null {
  const ascii = words.filter((word) => /^[\x20-\x7e]+$/.test(word)).map(escape);
  const other = words.filter((word) => !/^[\x20-\x7e]+$/.test(word)).map(escape);
  const parts = [
    ...(ascii.length > 0 ? [`(^|[^[:alnum:]])(${ascii.join('|')})([^[:alnum:]]|$)`] : []),
    ...other,
  ];
  return parts.length > 0 ? parts.join('|') : null;
}
