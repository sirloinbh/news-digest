import { z } from 'zod';

import { HttpError } from '../standard/http.js';

// Saves a posting as an application draft in dev-career-portfolio through shared-ai's service API: the write tool
// `dev_career_portfolio__create_application`, which only a caller named for it in AI_SERVICE_TOKENS may call
// (shared-ai#59). The same posting link is saved once, so a repeat answers with the first application. The token goes
// only in the Authorization header.

type NewApplication = {
  companyName: string;
  position: string;
  postingUrl: string;
  deadline: string | null;
};
type SavedApplication = { applicationId: number; duplicate: boolean };
/** `actingUser` is the signed-in user's ID; it is absent only when the sign-in is off (local development). */
export type ApplicationSaver = {
  save(application: NewApplication, actingUser?: string): Promise<SavedApplication>;
};

const TIMEOUT_MS = 15_000;
const answer = z.object({
  application: z.object({ id: z.number().int() }),
  duplicate: z.boolean(),
});
// shared-ai answers `{ result }` and the tool answers `{ result }` too, so accept one or two levels.
const envelope = z.object({
  result: z.union([answer, z.object({ result: answer })]),
});

export function createApplicationSaver(options: {
  url: string;
  token: string;
  fetchImpl?: typeof fetch;
}): ApplicationSaver {
  const fetchImpl = options.fetchImpl ?? fetch;
  return {
    async save(application, actingUser) {
      const response = await fetchImpl(
        `${options.url.replace(/\/+$/, '')}/api/service/tools/dev_career_portfolio__create_application`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${options.token}` },
          body: JSON.stringify({ input: application, actingUser }),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        },
      );
      if (!response.ok)
        throw new HttpError(
          response.status === 403 ? 502 : response.status,
          `shared-ai answered ${response.status}`,
        );
      const { result } = envelope.parse(await response.json());
      const done = 'application' in result ? result : result.result;
      return { applicationId: done.application.id, duplicate: done.duplicate };
    },
  };
}
