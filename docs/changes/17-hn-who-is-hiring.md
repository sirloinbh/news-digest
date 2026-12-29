# #17 Remote and Korea posts from the monthly Hacker News hiring thread

- `backend/src/jobs-postings/hn-hiring.ts`: a posting source with no key. It reads the newest submissions of the `whoishiring` user, picks the "Ask HN: Who is hiring?" thread and reads up to 200 top-level comments (sequentially, once a day at 08:00 Asia/Seoul).
- A comment is kept when its text mentions remote work or Korea/Seoul. Only the first line (as the title, the company is its first `|` part) and the link to the comment are stored, never the body (docs/sources.md). The stack is tagged from the text (typescript, node, react, python, go, rust, java, kotlin, aws, postgres and a few more).
- `PostingAdapter` gets `needsKeywords` and a nullable `keyEnv`. A source without a key runs with no setup; the owner's keywords, region and experience filters apply only to the sources that need keywords (Saramin, Work24), so an English post is never hidden by a Korean region filter.
- A thread with more comments than one run reads, or no thread found, closes nothing by absence (`complete: false`). Posts of earlier months are closed by the first run on a newer thread, whatever its length ([#132](132-close-old-hiring-posts.md)).
- `database/migrations/006_job_posting_tags.sql` adds `tags` to `job_postings`; the Jobs tab shows them as badges.
- Fixture tests only (no network).
