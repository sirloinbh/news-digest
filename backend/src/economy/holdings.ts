import { z } from 'zod';

import type { Db } from '../routes/shared.js';
import { HttpError } from '../standard/http.js';
import { type JobLog, type JobQueue, NonRetryable } from '../standard/jobs.js';

// The securities I hold in mock-trading, read through shared-ai's read-only tools (/api/service/tools, #31). The
// service token goes only in the Authorization header. The tool `mock_trading__list_holdings` answers rows with a
// symbol (or ticker) and a name; until mock-trading registers it, shared-ai answers 404 or 403 and the run keeps what
// it has.

export type Holding = { symbol: string; name: string };

const TOOL = 'mock_trading__list_holdings';
const TIMEOUT_MS = 15_000;
const row = z.object({
  symbol: z.string().optional(),
  ticker: z.string().optional(),
  name: z.string().optional(),
});
// The tool answers `{ result: rows }` and the service wraps it again as `{ result }`, so accept both shapes.
const answer = z.object({
  result: z.union([z.array(row).max(500), z.object({ result: z.array(row).max(500) })]),
});

export type HoldingsClient = { list(): Promise<Holding[]> };

export function createHoldingsClient(options: {
  url: string;
  token: string;
  fetchImpl?: typeof fetch;
}): HoldingsClient {
  const fetchImpl = options.fetchImpl ?? fetch;
  return {
    async list() {
      const response = await fetchImpl(
        `${options.url.replace(/\/+$/, '')}/api/service/tools/${TOOL}`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${options.token}` },
          body: JSON.stringify({ input: { limit: 200 }, actingUser: 'system' }),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        },
      );
      if (!response.ok)
        throw new HttpError(response.status, `shared-ai answered ${response.status} for ${TOOL}`);
      const { result } = answer.parse(await response.json());
      const rows = Array.isArray(result) ? result : result.result;
      const held = new Map<string, Holding>();
      for (const r of rows) {
        const symbol = (r.symbol ?? r.ticker ?? '').trim();
        const name = (r.name ?? '').trim();
        if (symbol) held.set(symbol, { symbol, name: name || symbol });
      }
      return [...held.values()];
    },
  };
}

/** Replaces the stored holdings: new ones are added, sold ones removed. An empty list clears the table. */
export async function saveHoldings(db: Db, holdings: Holding[]): Promise<void> {
  await db.query('DELETE FROM held_securities WHERE symbol <> ALL($1::text[])', [
    holdings.map((h) => h.symbol),
  ]);
  if (holdings.length === 0) return;
  await db.query(
    `INSERT INTO held_securities (symbol, name)
     SELECT x.symbol, x.name FROM jsonb_to_recordset($1::jsonb) AS x(symbol text, name text)
     ON CONFLICT (symbol) DO UPDATE SET name = EXCLUDED.name, updated_at = now()`,
    [JSON.stringify(holdings)],
  );
}

/**
 * The words a story is matched against: every holding's symbol and name, cleaned to what a keyword may hold (letters,
 * digits, spaces and . + # _ / -), at least two characters long.
 */
export async function readHeldWords(db: Db): Promise<string[]> {
  const result = await db.query<{ symbol: string; name: string }>(
    'SELECT symbol, name FROM held_securities',
  );
  const words = new Set<string>();
  for (const { symbol, name } of result.rows) {
    for (const raw of [symbol, name]) {
      const word = raw
        .replace(/[^\p{L}\p{N} .+#_/-]/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (word.length >= 2 && word.length <= 40) words.add(word);
    }
  }
  return [...words];
}

/**
 * The twice-daily holdings refresh. Without a client (no service token, a user step) it only logs. While the tool is
 * not there yet (404 or 403) it logs and keeps the stored holdings; a final 4xx ends the job at once, other failures
 * retry.
 */
export function holdingsQueue(db: Db, client: HoldingsClient | undefined, log: JobLog): JobQueue {
  return {
    name: 'holdings-refresh',
    policy: 'singleton',
    schedule: '10 6,18 * * *',
    expireInSeconds: 120,
    async handler() {
      if (!client) {
        log({ event: 'holdings_skipped', reason: 'AI_SERVICE_TOKEN is not set' });
        return { skipped: 'no client' };
      }
      try {
        const holdings = await client.list();
        await saveHoldings(db, holdings);
        log({ event: 'holdings_done', count: holdings.length });
        return { count: holdings.length };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (error instanceof HttpError && [403, 404].includes(error.status)) {
          log({ event: 'holdings_tool_unavailable', status: error.status });
          return { skipped: 'tool unavailable' };
        }
        // A warning: a retry may still work. The job runner writes the error line when the job really fails.
        log({ level: 'warn', event: 'holdings_failed', message: message.slice(0, 200) });
        if (
          error instanceof HttpError &&
          error.status >= 400 &&
          error.status < 500 &&
          ![408, 429].includes(error.status)
        )
          throw new NonRetryable(message);
        throw error;
      }
    },
  };
}
