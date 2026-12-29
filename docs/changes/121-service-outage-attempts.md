# Do not charge a story for a shared-ai outage (#121)

Every error from shared-ai counted as a failed attempt of the story, and a story is left alone for the day after two. Two short outages kept the hottest stories without a summary until the next day.

- `backend/src/ai/shared-ai.ts`: `ServiceUnavailable` for a network error, a timeout and every failed answer except 400, 413 and 422, which refuse this one request.
- `backend/src/ai/summaries.ts`: only an unusable answer or a refused request (`SummaryFailed`) counts against the story. Any other error stops the run and goes to the job runner, which retries with backoff.
- An `error` event inside a 200 answer still counts: that call may have spent tokens, which is what the limit is for (#90).

Test: `backend/test/summaries.test.ts`. It uses fakes; no paid request is made.
