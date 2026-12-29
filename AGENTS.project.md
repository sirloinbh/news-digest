# News Digest project-specific instructions

This file holds rules that apply only to news-digest. The common instructions are in [AGENTS.md](AGENTS.md) (centrally managed). If the two files differ, this file wins.

## Service rules

- Service name: News Digest.
- Dates are `YYYY-MM-DD`, and the service time zone is `Asia/Seoul`.
- Validate input on the server too. The input schemas live next to their routes in `backend/src` (for example `backend/src/feed/routes.ts`). The app has not adopted `shared/contract.ts`; do not add a second schema source.

## Work procedure (in addition to the common procedure)

- After opening a PR, review it 1 or 2 times with std-code-review section 8 (more only while blocking findings remain). Apply the improvements as additional commits, and register fixes that are too big for this PR as new issues.
- **When all required CI checks on the final head pass, the agent merges the PR** (`--merge --match-head-commit <the verified SHA>`). Do not merge while a check is failing or in progress, do not bypass protection rules (for example `--admin`), do not approve your own PR, do not push directly to main, and do not force push.
- Once production deploy is connected, merging to main is the deploy. At that point, add the deploy check procedure to this section ([Deployment and operations](docs/deployment.md)).

## Project-specific skills and docs

- Use the common skills (`std-*`). If a procedure needed only by this project appears, create it as `skills/news-*` and list it here.

## Project-specific verification commands

- Unit tests: `npm test`. The backend uses node:test (`backend/test`), and the UI uses Vitest and Testing Library (`frontend/src/*.test.tsx`).
- Browser checks: `npm run test:e2e`. Point `E2E_DATABASE_URL` (or `TEST_DATABASE_URL` if it is not set) at a test DB prepared with `db:migrate`. It uses API port 3214 and web port 5314, and never points at a personal DB.
- If the app has `shared/contract.ts` (opt-in, ADR-0026): edit it, then run `npm run contract:sync`. Do not edit the copy `backend/src/contract.ts` directly; the frontend imports `shared/contract.ts` itself.

## Sources and terms rules

- **Official APIs and RSS only.** Do not scrape a site whose terms forbid it. Before an adapter is built, its source's terms, rate limits and attribution rules are recorded in `docs/sources.md` (card #2). An adapter without a recorded entry does not merge.
- **Store and show titles, links and short summaries only.** Never store or display a full article body. Keep the source name and the original link on every item and link back to it.
- Respect each source's rate limit and cache headers (`ETag`, `Last-Modified`); one source failing must not stop the others.
- Source keys (Reddit, Saramin, Work24, DART, the security-alert read credential) are user steps (#11, #15, #23). They are read from the environment only and never committed or logged. Build adapters against recorded fixtures; CI makes no network calls.
- Cross-app sources: mock-trading already collects stock news. Whether news-digest reuses or takes over that collection is decided in #27 before any economy collector is built.

## Budgets

- Korean summaries and translations go through shared-ai with the service token, inside a daily budget set in configuration (card #5). When the budget is spent, items show their original title and link without a summary; collection continues.
- Summarize only top-ranked items, and never the same normalized URL twice.
- Fetch schedules run on the job runner (`features.jobs`); each source has its own interval and a retry limit.

## Privacy

- One user (the owner). Sign-in is the shared owner-only sign-in. Security-alert data from the owner's repos is shown only to the signed-in owner.
