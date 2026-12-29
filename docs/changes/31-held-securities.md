# Highlight news about the securities I hold in mock-trading (#31)

- Migration 019 adds `held_securities` (symbol, name). `backend/src/economy/holdings.ts` reads the holdings through shared-ai's service API (`POST /api/service/tools/mock_trading__list_holdings`, bearer `AI_SERVICE_TOKEN`, rows with `symbol` or `ticker` and `name`) and the job `holdings-refresh` (06:10 and 18:10) replaces the stored rows; an empty answer clears them.
- Contract status: mock-trading and shared-ai do not have this read tool yet. Until they do, shared-ai answers 404 or 403: the run logs `holdings_tool_unavailable` and keeps what it has, so there is no badge and nothing fails. Without `AI_SERVICE_TOKEN` the job only logs a skip. The tool, its shared-ai registration and the token entry that allows it for news-digest are outside this repository.
- `feed/store.ts`: on the Economy tab a story whose title, summary or tags name a holding (symbol or name; ASCII words stand alone, Korean names match anywhere, like the stack keywords) gets `held: true` and comes before every other story, hottest first among the held ones (since [#144](144-held-freshness.md) only for 48 hours). Other tabs never read the holdings.
- The feed shows a "Held" badge next to "My stack".
- Tests: `backend/test/held-securities.test.ts` (client, job paths, replacement, ordering), `feed-page.test.tsx` (badge).
