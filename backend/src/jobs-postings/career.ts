import { z } from 'zod';

import { HttpError } from '../standard/http.js';

// The owner's skills and experience, read through shared-ai's read-only tools (/api/service/tools, #18). The service
// token is sent only in the Authorization header and is never logged or stored.

type Skill = { name: string; proficiency: number };
export type Profile = { skills: Skill[]; years: number | null };

const TIMEOUT_MS = 15_000;
const skill = z.object({ name: z.string(), proficiency: z.coerce.number().min(0).max(5) });
const career = z.object({ startDate: z.string(), endDate: z.string().nullable().optional() });
// The tool answers `{ result: rows }` and the service wraps it again as `{ result }`, so accept both shapes.
const rows = <T extends z.ZodType>(item: T) =>
  z.object({
    result: z.union([z.array(item).max(500), z.object({ result: z.array(item).max(500) })]),
  });

export type CareerClient = { profile(today?: Date): Promise<Profile> };

/** Whole years covered by the careers, overlaps counted once (an open-ended career counts up to `today`). */
export function yearsOfExperience(
  careers: { startDate: string; endDate?: string | null }[],
  today: Date,
): number {
  const spans = careers
    .map(
      (c) =>
        [Date.parse(c.startDate), c.endDate ? Date.parse(c.endDate) : today.getTime()] as const,
    )
    .filter(([from, to]) => Number.isFinite(from) && Number.isFinite(to) && to > from)
    .sort((a, b) => a[0] - b[0]);
  let total = 0;
  let end = -Infinity;
  for (const [from, to] of spans) {
    const start = Math.max(from, end);
    if (to > start) total += to - start;
    end = Math.max(end, to);
  }
  // A small tolerance, so two calendar years (730 days) do not count as one year because of the leap day.
  return Math.floor(total / (365.25 * 24 * 3600 * 1000) + 0.02);
}

export function createCareerClient(options: {
  url: string;
  token: string;
  fetchImpl?: typeof fetch;
}): CareerClient {
  const fetchImpl = options.fetchImpl ?? fetch;
  async function call<T extends z.ZodType>(tool: string, item: T): Promise<z.infer<T>[]> {
    const response = await fetchImpl(
      `${options.url.replace(/\/+$/, '')}/api/service/tools/${tool}`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${options.token}` },
        body: JSON.stringify({ input: { limit: 200 }, actingUser: 'system' }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      },
    );
    if (!response.ok)
      throw new HttpError(response.status, `shared-ai answered ${response.status} for ${tool}`);
    const { result } = rows(item).parse(await response.json());
    return Array.isArray(result) ? result : result.result;
  }
  return {
    async profile(today = new Date()) {
      const skills = await call('dev_career_portfolio__list_skills', skill);
      // Years are a bonus: without them the posting's required years are not compared.
      const careers = await call('dev_career_portfolio__list_careers', career).catch(() => null);
      return {
        skills: skills.map((s) => ({ name: s.name, proficiency: s.proficiency })),
        years: careers ? yearsOfExperience(careers, today) : null,
      };
    },
  };
}
