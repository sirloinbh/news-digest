# Refill a briefing that was stored without any story (#120)

The comment on `makeBriefing` said that a second run fills in an empty briefing, but the insert did nothing on a conflict, and an empty briefing was marked as pushed.

- `backend/src/briefing/store.ts`: a later run the same day replaces the topics when all of them are empty. A briefing with at least one story stays as it is.
- `backend/src/push.ts`, `backend/src/briefing/queue.ts`: an empty briefing sends nothing and is not marked as pushed, so the run that fills it in also pushes it.
- The job still runs once a day (07:30 by default). This change makes a second run work; it does not add one.

No migration. Tests: `backend/test/briefing.test.ts` (needs `TEST_DATABASE_URL`), `backend/test/push.test.ts`.
