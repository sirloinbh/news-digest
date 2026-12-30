# Weekly deep read (#198)

Every Saturday at 08:00 the app writes study notes from five long technical articles of the past week. They are on the
new page "Deep read" (`/deep-read`), with buttons for older and newer weeks.

- `backend/src/deep-read/articles.ts`: picks from the top 100 posts of the week on DEV Community: at least 7 minutes of
  reading time, no talk, career or contest tags, one post an author, and none marked as written by an AI alone. The order
  is by reactions, with a boost for the stack keywords.
- `backend/src/deep-read/job.ts`: the job `deep-read`, one request for each article to shared-ai's job
  `news-digest-deep-read` (Claude Fable 5.2, sirloinbh/shared-ai#172). Notes are stored one by one, so a run after an
  outage makes only the missing ones. A run makes at most six requests.
- `GET /api/deep-reads?week=`: the notes of a week.
- `database/migrations/033_deep_reads.sql`: one new table.

Choices:

- **Only DEV Community.** Its API gives the full text and its robots.txt allows use as input for an AI
  (`ai-input=yes`). Toss Tech, Woowahan and Naver D2 have full texts in their feeds too, but `docs/sources.md` allows only
  title, link and description from them. The options are on #198.
- **The article text is never stored or shown.** It is in memory for one request, cut to 50,000 characters. The page shows
  the notes and links to the article.
- **Cap and switch are in shared-ai**: $14 per credit cycle, and `AI_JOBS_OFF`.

First-week check: the real cost against the estimate of $9.46 a month, on #198.
