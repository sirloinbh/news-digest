# Read every page of a GitHub alert list (#142)

The alert reader read one page of 100 per kind and treated the kind as fully read, so open alerts past the first page were marked resolved.

- `backend/src/security-alerts/github.ts`: follows GitHub's `Link` header for up to 10 pages (1000 alerts of a kind in a repo). A next page on another host is refused, because the token goes with the request. An alert that moves to the next page while the list is read is kept once.
- `backend/src/security-alerts/queue.ts`: a kind that has still more pages is `partial`. What was read is stored, nothing of that kind is resolved, and the log has an `alerts_partial` line.

No migration. Tests: `backend/test/security-alerts.test.ts` (the resolve test needs `TEST_DATABASE_URL`).
