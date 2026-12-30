# Backend tests that failed by chance (#208)

Test files and the README only; the app does not change.

- **Clock.** A job takes the start of its run from the clock of the machine, and PostgreSQL stamps the rows with its own.
  With the database a little behind, a row that was just seen looked older than the run and was closed.
  `backend/test/database-clock.ts` stops `Date` at the database time in the six tests that depend on it. On the server
  both containers share one clock.
- **Port.** `listen(0)` sometimes gives a port that `fetch` refuses ("bad port"). `backend/test/listen.ts` serves an app on
  an accepted port with the managed `listenLocally`, and every backend test that used `listen(0)` now uses it.
- **README.** The demo section says where the app runs.
