# Close the posts of earlier hiring threads (#132)

A run reads at most 200 comments of the monthly Hacker News thread and closed missing posts only when that was all of them. Hiring posts have no deadline, so with a busy thread nothing was ever closed.

- `backend/src/jobs-postings/types.ts`: a source can return `openSince`. Its postings from before that time are closed, also after an incomplete run.
- `backend/src/jobs-postings/hn-hiring.ts`: `openSince` is the time of the newest hiring thread, because a comment is never older than its thread. When no thread is found it is 45 days ago.
- It uses the stored `posted_at`, so no migration is needed.

Tests: `backend/test/hn-hiring.test.ts`, `backend/test/jobs-postings.test.ts`.
