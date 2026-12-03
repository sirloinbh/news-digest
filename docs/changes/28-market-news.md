# Collect Korean market news (#28)

- `backend/src/collect/sources/economy-news.ts`: four RSS adapters (Hankyung economy and stocks, Maeil economy and stocks; title and link only) and `naverNews`, which searches the Naver News API for 경제, 증시, 금리, 환율 and 반도체 (30 newest each) with `NAVER_CLIENT_ID` and `NAVER_CLIENT_SECRET`. The Naver adapter is added in `server.ts` only when both are set. Option A of #27: news-digest collects its own economy news; mock-trading keeps its copy.
- The sources are listed under the `economy` topic, so the Economy tab shows them.
- Naver's terms: items link to the original article and keep only title and date; `retentionDays: 14` deletes older Naver articles after each run (the terms allow 21 days); stories whose only articles were deleted go away with the next regrouping. Naver results never reach an AI: the summary job skips every story that has a Naver article, and the shared-ai tools (`list_top_stories`, `today_summary`) leave such stories out (`AI_BLOCKED_SOURCES`, `forAi`).
- `docs/sources.md`: Maeil is now Use with conditions (its category feeds answered plain requests on 2026-12-04).
- `.env.example` and `compose.yaml`: the two Naver variables. User step: put the Naver Client-Id and Secret in SSM at `/sirloinbh/shared/naver-client-id` and `/sirloinbh/shared/naver-client-secret` (one shared key, ADR-0014).
- Tests: `backend/test/economy-news.test.ts` (fixtures, headers, deduplication, retention, AI exclusion).
