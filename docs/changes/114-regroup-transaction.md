# Run the story regroup one at a time inside a transaction (#114)

Every collector regroups the stories when it finishes, and several finish in the same minute. The regroup was a series of separate statements, so one run could delete the new stories of another before their articles were linked, and the first run then failed on the foreign key.

| File                             | Change                                                                                                                          |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `backend/src/collect/stories.ts` | The regroup is one transaction behind `pg_advisory_xact_lock`. New stories go in with one statement. Unchanged rows are skipped |
| `backend/src/collect/queue.ts`   | Takes the pool, because a transaction needs its own connection                                                                  |
| `backend/src/ai/summaries.ts`    | A story that was merged away is skipped before the call, and a foreign key error on either insert no longer ends the run        |

- A story deleted during its AI call logs `summary_story_gone` (not an error). Its tokens count for the rest of that run only; keeping them in the daily total is #115.
- The unchanged-row check saves little while a score is still decaying, because almost every score moves between two runs.

Tests: `backend/test/rank.test.ts` (two regroups in parallel, five rounds), `backend/test/summaries.test.ts` (a story removed during the run).
