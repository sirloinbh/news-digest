# #3 Source adapter interface, fetch schedule and article store

- `backend/src/collect/`: the `Adapter` interface (`types.ts`), URL cleaning and the dedupe key (`url.ts`), the HTTP client with timeout, size limit, User-Agent and ETag / If-Modified-Since (`http.ts`), an RSS 2.0 and Atom parser that never keeps a body (`rss.ts`), the store (`store.ts`) and one job queue with its own cron per source (`queue.ts`).
- Adapters: Hacker News and CISA KEV (JSON), Kakao Tech (RSS). Each row in `docs/sources.md` says Use.
- `database/migrations/003_articles.sql`: `sources` and `articles` (unique `url_key`).
- `runtime.ts` (job start with retries, from mock-trading), `server.ts` starts the queues, `GET /api/jobs/status` is registered and in `openapi.ts`.
- New packages, exact versions: `fast-xml-parser` 5.12.1 (checked on #3) and `pg-boss` 12.38.0 (the version every app with `features.jobs` uses). Lockfile changed; `ioc-scan` reports no suspicious items.
- A 4xx other than 408 and 429 ends the job at once; other errors retry with the shared backoff. The failure and its time are stored on the `sources` row, and one source failing does not touch another.
- Tests use fixtures only (no network). The store test runs when `TEST_DATABASE_URL` is set (CI).
- Without the shared sign-in (the e2e API, a local dev run) the server starts no job runner unless `JOBS_MODE` is set, so CI makes no network calls; on the server the sign-in is on and the jobs run.
