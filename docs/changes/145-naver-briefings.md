# Keep Naver results out of stored briefings (#145)

The morning briefing copied the title and link of the top economy stories into a row that is never deleted. A Naver result could stay there past the 14 days this project allows ([sources](../sources.md)).

- `backend/src/briefing/store.ts`, `backend/src/feed/store.ts`: a story that only Naver has is left out of the briefing. It still shows on the Economy tab until its 14 days are over.
- A story that another source has too stays in. It already shows the title and link of the other source, never Naver's (#113). The word "Naver" can remain in its list of source names.
- Chosen over deleting or blanking old briefings: past days stay complete, and nothing depends on a cleanup job.
- No stored row needs a cleanup, because the app was not deployed yet (checked 2026-12-29).

Test: `backend/test/economy-news.test.ts`.
