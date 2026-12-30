# Private security brief (#200)

Every morning at 07:10 the app writes a short brief about the open findings in my repos: what to upgrade first, to which
version, in which repo, and why. It is at the top of the Security page.

- `backend/src/security-alerts/brief.ts`: the job `security-brief`, after the dependency check (06:10) and the alert
  collector (06:40). It asks shared-ai's job `news-digest-security-brief` (Claude Opus 5.6, sirloinbh/shared-ai#172).
- `GET /api/security/brief`: the latest brief, or null when no finding is open.
- `database/migrations/034_security_briefs.sql`: one new table.

Choices:

- **No call without news.** A day without an open finding, or with the same findings as the last brief, makes no call. The
  page keeps the last brief with its day.
- **It stays private.** The text is in the database and on the page behind the sign-in. It is in no push, log line, job
  result, issue or AI tool.
- **What is sent:** package, version, severity, vulnerability id, summary, fixed version and repo names; for a GitHub alert
  its kind, severity, title and repo. The place in the code and the links stay here, and of a leaked secret only its type
  is sent. At most 150 lines, the most urgent first.
- **Cap and switch are in shared-ai**: $12 per credit cycle, and `AI_JOBS_OFF`.

Until the GitHub token is set (#23) both checks skip, no finding is stored, and this job makes no call.

First-week check: the real cost against the estimate of $7.80 a month, on #200.
