import type { Db } from '../routes/shared.js';

/**
 * Makes sure the `sources` row exists before rows that point at it are stored. A first run would otherwise fail on the
 * foreign key and only succeed on the retry. An existing row keeps its fetch state and only gets its name refreshed.
 */
export async function ensureSource(db: Db, source: { id: string; name: string }): Promise<void> {
  await db.query(
    `INSERT INTO sources (id, name) VALUES ($1, $2)
     ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name`,
    [source.id, source.name],
  );
}
