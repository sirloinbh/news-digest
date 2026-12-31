# today_summary answers in the shape of all apps (#213)

home logged `headline_read_failed` for news-digest: the tool returned `{ topics }`, not the five fields of "The `today_summary` tool" in project-standards `docs/ai-tools.md`.

- `backend/src/today-summary.ts`: `date`, `headline`, `items`, `empty` and `path` for one Seoul day. It counts the stories published that day, in total and per topic, and the open job postings found that day. An optional `date` picks another day.
- **`topics` is gone.** No code reads it: shared-ai keeps only the five fields and home reads `headline` and `empty`. The contract also allows no titles in this tool. A chat gets the stories from `list_top_stories`.
- `path` is `/briefing`, the page about today.
- `topStories` of the briefing lost its option `forAi`, which only this tool used.

To undo: revert this pull request.

Tests: `backend/test/today-summary.test.ts`, `backend/test/ai-tools-call.test.ts`.
