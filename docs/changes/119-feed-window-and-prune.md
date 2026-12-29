# Read only recent stories in the feed and delete old ones (#119)

The feed sorted and matched keywords over every story ever stored, and only Naver articles were ever deleted.

- `backend/src/feed/store.ts`: the feed (with or without "Unread"), the briefing and the AI tools read the stories of the last 7 days, the window in which stories are scored. A search and the bookmarks still look at everything. `database/migrations/029_stories_day_idx.sql` adds the index for it.
- `backend/src/collect/prune.ts`: a job at 04:15 deletes stories and articles 90 days after their source last listed them, together with the summary and the read mark. Bookmarked stories stay.
- **Retention: 90 days.** Long enough to find something from the last months with the search. Change `RETENTION_DAYS` to set another period.
- The age is the last time the source listed the article, not its publish date: a feed that still carries an old entry would store it again on the next run.
- news-digest was not deployed when this was merged, so no stored data was deleted by it.

Tests: `backend/test/prune.test.ts`.
