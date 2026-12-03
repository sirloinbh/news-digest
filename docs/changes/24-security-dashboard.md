# #24 Security dashboard for the alerts of my repos

- `backend/src/security-alerts/github.ts`: reads one repo's open Dependabot, code scanning and secret scanning alerts and its open `type/security` issues with the read-only token (card #23). A feature that is off (404 or 403) counts as none and is left out of what was read. From a secret alert only the type name, number and link are kept, never the secret. Takes `fetch` as a parameter, so tests use fixtures.
- `queue.ts`: the daily job `security-alerts` (06:40 Asia/Seoul) for the same repo list as the dependency check (`SECURITY_REPOS`). An alert gone from a fresh read of a kind that was read is resolved; a repo or kind that could not be read keeps its alerts. If no repo can be read the job fails (a 4xx such as a bad token ends it at once). Without `GITHUB_SECURITY_TOKEN` it only logs that it skipped.
- `database/migrations/010_repo_alerts.sql`: `repo_alerts` and `alert_trend` (one row per day and severity, rewritten on a rerun).
- `GET /api/security/alerts`: totals by severity, open alerts by repo (the most severe repo first, each repo's alerts most severe and oldest first, with age in days) and the 30-day trend.
- Security tab: "Alerts in my repos" with severity cards, a trend chart, and per repo the alerts with a link to the alert (and to the fix pull request when one is known).
- Not done here: the compliance ✗ items (no stable machine-readable source yet) and fix-PR links (the Dependabot list does not return them; `fixUrl` is stored and shown once a later change fills it).
- Tests: reader fixtures (four lists, secret value never kept, PRs skipped, features off), queue skip and failure rules, and with a database the dashboard, resolve and trend; page tests.
