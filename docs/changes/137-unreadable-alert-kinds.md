# #137 Tell a token without alert access apart from a disabled feature

- `backend/src/security-alerts/github.ts`: a 404, or a 403 that says the feature is off, counts as no alerts. A 403 or 429 for a rate limit throws a retryable error. Any other 403, and a 404 on the issue list (issues turned off answer 410, so a 404 means no access), marks the list as unreadable.
- `queue.ts`: unreadable lists are logged and stored per repo. A kind that no repo could be read for fails the job after everything else is saved. Stored alerts of an unread list stay.
- `database/migrations/022_alert_unreadable.sql`: a new table; no existing row changes.
- `GET /api/security/alerts` adds `unreadable`; the alerts panel names those lists instead of saying there are no alerts.
- Tests: reader (permission 403, rate limits, feature off), job rules, with a database the stored lists, and the panel.
