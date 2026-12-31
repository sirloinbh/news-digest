import type { z } from 'zod';

/**
 * Checks each entry of a list by itself (#210): a malformed one is left out and counted, and the others stay. When no
 * entry of a filled list passes, the site changed its format, so the run fails with the first problem.
 */
export function readEach<T>(schema: z.ZodType<T>, list: unknown[]): { rows: T[]; skipped: number } {
  const rows: T[] = [];
  let problem: z.ZodError | undefined;
  for (const entry of list) {
    const parsed = schema.safeParse(entry);
    if (parsed.success) rows.push(parsed.data);
    else problem ??= parsed.error;
  }
  if (rows.length === 0 && problem) throw problem;
  return { rows, skipped: list.length - rows.length };
}
