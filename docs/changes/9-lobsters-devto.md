# #9 Collect Lobsters and dev.to top posts (Hacker News was already on)

- `backend/src/collect/sources/lobsters.ts`: `https://lobste.rs/hottest.json`, the 25 hottest posts, hourly (`:20`). It is not a documented API, so it is best effort as `docs/sources.md` says: our User-Agent, ETag and If-Modified-Since, title and link only. A text post (no `url`) links to its discussion page. Score is the points, comments the comment count, tags are the Lobsters tags.
- `backend/src/collect/sources/dev-to.ts`: `https://dev.to/api/articles?top=1&per_page=30` (the public Forem API, no key), every two hours (`:40`). Score is the public reactions, comments the comment count; no description is kept.
- Both are registered in `collect/index.ts` and get a queue with its own cron like the other sources. Their ids are listed under no other feed topic, so their stories show on the Developer tab (`feed/topics.ts`).
- Ranking: `collect/rank.ts` has a scale per source so points compare across sources (Lobsters 60 points and 40 comments, dev.to 150 reactions and 30 comments count as "big", Hacker News stays 300 and 150).
- Tests use fixtures only (`backend/test/dev-sources.test.ts`): items, a text post, blank titles, a 304, tag formats, the dev.to URL and a bad answer.
