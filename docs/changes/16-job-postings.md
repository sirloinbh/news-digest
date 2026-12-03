# #16 Job postings from Saramin and Work24

- `backend/src/jobs-postings/`: two posting adapters (`saramin.ts`, `work24.ts`) behind the `PostingAdapter` interface (`types.ts`), the filter rules (`filters.ts`), the store (`store.ts`), one queue per source (`queue.ts`) and the routes (`routes.ts`).
- `database/migrations/005_job_postings.sql`: `job_postings` (unique by source and external id, `closed_at` instead of a delete) and the one-row `job_filters`.
- Collection runs once a day per source (Saramin 07:20, Work24 07:40 Asia/Seoul), one request per keyword (at most 5 keywords), far under Saramin's 500 a day.
- Keys come from the environment only: `SARAMIN_ACCESS_KEY`, `WORK24_AUTH_KEY` (user step #15). Without a key, or without keywords, the run does nothing and logs `jobs_skipped`. The key is replaced by `***` in any stored or logged error.
- Filters: keywords go to the source. Region and years of experience are applied here on what comes back; a posting that does not state its region or experience is kept.
- New and closed: a posting is new for two days after it is first seen. It is closed when a complete run no longer lists it, or when its deadline (Asia/Seoul date) has passed. A run that could not fetch everything (a source says it has more than one answer holds) closes only by deadline. A posting that returns opens again.
- Routes: `GET /api/job-postings?state=open|closed`, `GET` and `PUT /api/job-filters` (in `openapi.ts` and `docs/openapi.json`).
- Jobs tab (`/jobs`): filter form, open and closed lists, a "New" or "Closed" badge, the deadline, the source credit ("Powered by Saramin and Work24"; screens are English only) and a link on every posting.
- Tests use made-up fixtures only. The Work24 answer shape comes from the public spec and has not been checked against a real answer; check it when the key arrives (#15). The store and route tests run when `TEST_DATABASE_URL` is set (CI).
