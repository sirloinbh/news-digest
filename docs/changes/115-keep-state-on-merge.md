# Keep bookmarks, read marks and summaries when two stories merge (#115)

When two stories merge, the lowest id stays and the other story is deleted. Its bookmark, read mark and paid summary were deleted with it. They now move to the story that stays, in the same transaction.

| File                                        | Change                                                                                                                                   |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `backend/src/collect/stories.ts`            | Before the delete, the earliest read and bookmark times move to the story that stays, and the summary moves when that story has none     |
| `backend/src/ai/summaries.ts`               | The daily budget is counted in `summary_usage`. A summary that comes back after its story merged is saved on the story that has the link |
| `database/migrations/028_summary_usage.sql` | New table: tokens per Seoul day, filled from the existing rows. No existing row changes                                                  |

- When both stories have a summary, the one of the story that stays is kept.
- A story that splits keeps its marks and its summary; the new story starts without them.
- `story_summaries.tokens` and `summary_failures.tokens` are still written, as the cost of one story.

Tests: `backend/test/rank.test.ts` (merge and split), `backend/test/summaries.test.ts` (merge during the call, daily total).
