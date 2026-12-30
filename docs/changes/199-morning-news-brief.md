# Written morning brief and cheaper summaries (#199)

Every morning at 07:15 the app writes one page about the day's top stories. It stands above the lists on the Briefing
page, which the job of 07:30 stores and pushes as before.

- `backend/src/ai/morning-brief.ts`: the job `morning-brief`. It sends the fresh stories (48 hours) of each topic, at most
  15 developer, 10 security and 10 economy, with title, source and our own summary. Stories of the last brief are left
  out. A day without a new story makes no call.
- `backend/src/ai/shared-ai.ts`: `ask(job, prompt)` runs a named job of shared-ai (sirloinbh/shared-ai#172). Summaries use
  `news-digest-summary` (Claude Sonnet 5.6) and the brief uses `news-digest-brief` (Claude Opus 5.6).
- `backend/src/ai/summaries.ts`: at most 20 summary calls a day, the number of the cost estimate, next to the budget in
  estimated tokens.
- `GET /api/briefing` has `brief` (text and time, or null).
- `database/migrations/031_morning_briefs.sql`, `032_summary_calls.sql`: one new table and one new column. No row changes.

Choices:

- **Cap and switch are in shared-ai.** Each job has its own dollar cap per credit cycle there ($10 for summaries, $9 for
  the brief), and `AI_JOBS_OFF` in the shared-ai settings turns one off, like the jobs of the other apps. A job that is off
  or over its cap ends the run here without a retry; the lists stay.
- **Blocked sources stay out.** A story with any article from `AI_BLOCKED_SOURCES` (Naver) is not sent, even when another
  source has it too.
- **Links come from the app.** Claude names a story by its number and the app puts the link in. A link in the answer
  itself is dropped, so a headline cannot place one.
- Only titles, sources and our summaries are sent, never an article text. The brief says so on the page.

First-week check: the real cost against the estimate of $12.60 a month, on #199.
