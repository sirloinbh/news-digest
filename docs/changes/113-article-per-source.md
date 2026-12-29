# Store one article per source and link (#113)

`articles` kept one row per link for all sources, so a second source with the same link was never recorded and overwrote the first one's points. Now each source has its own row, and the 25% bonus per extra source, the topic tabs and the source names work for a shared link.

| File                                              | Change                                                                                                  |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `database/migrations/027_articles_per_source.sql` | `UNIQUE (source_id, url_key)` instead of `UNIQUE (url_key)`, plus an index on `url_key`. No row changes |
| `backend/src/collect/store.ts`                    | The conflict target is `(source_id, url_key)`: a fetch only refreshes its own source's points           |
| `backend/src/collect/stories.ts`                  | The regrouping also loads older articles that share a link or a story with a recent one                 |
| `backend/src/collect/rank.ts`                     | A Naver article leads a story only when the story has no other article                                  |

Readers checked:

- Summaries are unique per link. Without the change in `stories.ts`, a link that a second source brings up after the 7-day window would start a second story, which could never get a summary. It now joins the story it already has.
- The Naver retention deletes only Naver's row. Without the change in `rank.ts`, a story led by the Naver row would keep Naver's title after the delete and could then reach the AI tools, which Naver's terms forbid (`docs/sources.md`).
- A story with a Naver article still never goes to shared-ai. More stories have one now, so an economy story that Naver also returns has no Korean summary while the Naver row exists (up to 14 days).
- The feed's source list already used distinct names, and the security news list reads each publisher's own links: no change.

Tests: `backend/test/rank.test.ts`, `backend/test/economy-news.test.ts`. The database cases run in CI, which has a database.
