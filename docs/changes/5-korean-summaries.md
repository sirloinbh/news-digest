# #5 Korean summaries of top stories through shared-ai

- `backend/src/ai/shared-ai.ts`: the shared-ai service caller (`POST /api/service/chat` with the app's bearer token, ADR-0019). It reads the event stream, parses `{summary, tags}` and estimates tokens (characters / 3). A `limit` event raises `LimitReached`.
- `backend/src/ai/summaries.ts`: `summarizeTop` summarizes the top 20 stories that have no summary, up to 8 per run, inside a daily token budget (`NEWS_AI_DAILY_TOKENS`, default 60000, counted per Seoul day in `story_summaries`). Over budget or at the monthly limit it stops; items then show the original title and link. A failing story is logged and retried next run. The queue `summarize-top` runs at :10 and :40.
- `database/migrations/011_summaries.sql`: `story_summaries` (one row per story, unique `url_key` so a link is never summarized twice, model, estimated tokens, day).
- `server.ts` and `compose.yaml` read `SHARED_AI_URL` and `SHARED_AI_SERVICE_TOKEN`; without both the job is off. `.env.example` lists the three variables.
- Only the title, link and source names are sent: the app never stores article bodies, so the summary says what the title tells and does not invent facts.
- shared-ai writes the `ai_usage` rows for each call (its side, #53). The token and the shared-ai URL on the server are user steps (the token goes into shared-ai `AI_SERVICE_TOKENS` and this app's secret store).
- Tests: the event parser, the client (fake fetch) and the job with a fake service; DB tests run when `TEST_DATABASE_URL` is set (CI). No new packages.
