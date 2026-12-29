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

/**
 * The answer for the browser when shared-ai refuses. Its status is never passed on: the browser reads a 401 as the end
 * of my own session, and a 400 or 404 as a mistake in my request.
 */
function refused(status: number): HttpError {
  if (status === 401 || status === 403)
    return new HttpError(
      502,
      `shared-ai refused the save (${status}). Check the service token and its permission`,
    );
  if (status === 429 || status === 503)
    return new HttpError(503, `shared-ai is busy or unavailable (${status}). Try again later`);
  return new HttpError(502, `shared-ai could not save the posting (${status})`);
}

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
      ).catch(() => {
        throw new HttpError(503, 'shared-ai did not answer. Try again later');
      });
      if (!response.ok) throw refused(response.status);
      const parsed = envelope.safeParse(await response.json().catch(() => null));
      if (!parsed.success)
        throw new HttpError(502, 'shared-ai sent an answer this app cannot read');
      const { result } = parsed.data;
      const done = 'application' in result ? result : result.result;
      return { applicationId: done.application.id, duplicate: done.duplicate };
    },
  };
}
