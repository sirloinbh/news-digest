# One malformed story drops only itself (#210)

- Lobsters sends `"url": null` for a text post. The adapter accepted a missing or empty `url` only, and the list was checked as a whole, so every run failed and nothing was stored.
- `backend/src/collect/read-each.ts` checks each entry by itself. Lobsters and DEV Community use it, and both accept `null` for the fields they can do without.
- `collect_done` in the log has `skipped` when entries were left out. An answer in which no entry is usable still fails the run, so a changed format is noticed.

Test: `backend/test/dev-sources.test.ts`.
