import type { Db } from '../routes/shared.js';

export type CheckName = 'alerts' | 'dependencies';
/** `lastSuccessAt` is null when the check has never saved a result. */
export type CheckState = { lastSuccessAt: string | null; unreadRepos: string[] };

export async function saveCheck(db: Db, name: CheckName, unreadRepos: string[]): Promise<void> {
  await db.query(
    `INSERT INTO security_checks (name, unread_repos) VALUES ($1, $2)
     ON CONFLICT (name) DO UPDATE SET succeeded_at = now(), unread_repos = EXCLUDED.unread_repos`,
    [name, JSON.stringify(unreadRepos)],
  );
}

export async function readCheck(db: Db, name: CheckName): Promise<CheckState> {
  const result = await db.query<{ succeeded_at: Date; unread_repos: string[] }>(
    'SELECT succeeded_at, unread_repos FROM security_checks WHERE name = $1',
    [name],
  );
  const row = result.rows[0];
  return row
    ? { lastSuccessAt: row.succeeded_at.toISOString(), unreadRepos: row.unread_repos }
    : { lastSuccessAt: null, unreadRepos: [] };
}
