# Summaries for the stories of the brief (#211)

None of the 35 stories of the first brief had a summary. The 20 summaries of the day were spent between 00:40 and 02:40, and they went to the 20 hottest stories of all topics together, while the brief takes the hottest of each topic.

- **Which stories:** `summarizeTop` takes the stories that the next brief would take (`pickStories` of the morning brief) that have no summary yet: the hottest of every topic first, then the second of every topic, and so on. Muted stories and those of the last brief get none.
- **When:** 06:50, 12:50 and 18:50 instead of every 30 minutes. By the end of these runs the day may have had 12, 16 and 20 calls. A part that is not used goes to the next run.
- The caps are the same: 20 calls a day, `NEWS_AI_DAILY_TOKENS`, and the dollar cap in shared-ai.
- The 12 morning calls cover about the first four stories of each topic. The others in the brief have a title and a source, or a summary from the evening before.

To undo: revert this pull request.

Tests: `backend/test/summaries.test.ts` and `backend/test/rank.test.ts`.
