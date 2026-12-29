# Create the source row before the first article save (#117)

An article points at its source row, but the collector stored the articles first. The first run of every source failed on the foreign key, wrote an error line and worked only on the retry.

- `backend/src/collect/queue.ts`: the run calls `ensureSource` first, as the job posting and advisory queues already do.

Test: `backend/test/collect.test.ts` runs a collector on an empty database.
