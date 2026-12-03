# #4 Rank articles by hotness and group the same story

- `backend/src/collect/rank.ts` (pure): hotness from points and comments, normalized per source (Hacker News 300 points = 100 elsewhere), halved every 12 hours of age; an unscored item (feed post, advisory) gets a base of 0.3. Stories group articles with the same cleaned link or a near-identical title (word overlap of 0.75 or more, at least three words, published within 72 hours of each other). A story shows its hottest article's title and link; each extra source adds 25% (cap +100%).
- `backend/src/collect/stories.ts`: `refreshStories` regroups the last 7 days of articles and rescores them; a story keeps its id when its articles already had one (the lowest id wins on a merge); empty stories are deleted. `topStories` reads the ranking. Safe to run again.
- `database/migrations/004_stories.sql`: `stories` and `articles.story_id`.
- `collect/queue.ts` runs `refreshStories` after each successful fetch; a failure there is logged and never fails the fetch.
- Tests: pure fixtures (normalization, decay, similarity, grouping, the top order of a fixture day) and a DB test (runs when `TEST_DATABASE_URL` is set, as in CI).
- No new packages.
