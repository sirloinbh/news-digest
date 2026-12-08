# Count failed summary calls in the daily budget (#90)

- `ai/shared-ai.ts`: an unusable answer or an `error` event after shared-ai replied throws `SummaryFailed`, which carries the estimated tokens the call used.
- `ai/summaries.ts`: those tokens are added to the day's spent tokens, and each failure is recorded per story and Seoul day. A story that failed twice today is skipped until tomorrow (before, every run called shared-ai again).
- `database/migrations/021_summary_failures.sql`: the `summary_failures` table.
- Tests: `backend/test/summaries.test.ts` (tokens on an unusable answer, budget use, at most two tries a day).
