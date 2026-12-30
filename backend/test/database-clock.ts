import type { TestContext } from 'node:test';

import type { Pool } from 'pg';

/**
 * Stops `Date` at the database's current time for the rest of the test. A job takes the start of its run from `Date`,
 * and the rows it sees get PostgreSQL's `now()`. A database in a container can be a little behind this machine, and then
 * a row that was just seen looks older than the run.
 */
export async function useDatabaseClock(t: TestContext, pool: Pool): Promise<void> {
  const { rows } = await pool.query<{ now: Date }>('SELECT now() AS now');
  t.mock.timers.enable({ apis: ['Date'], now: rows[0].now.getTime() });
}
