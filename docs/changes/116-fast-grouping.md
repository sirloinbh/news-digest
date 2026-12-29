# Stop the story regroup from blocking the API (#116)

The grouping compared every pair of titles within 72 hours and split both titles into words again for each pair, in the API process. A few thousand articles froze the API and its health check for seconds after every collection.

`backend/src/collect/rank.ts` now splits each title once and compares a title only with titles that share one of its rare words. Titles that reach the 75% limit always share one, so the stories are the same as before.

Measured on one PC with made-up titles, the same groups each time:

| Articles | Before | After  |
| -------- | ------ | ------ |
| 1,400    | 3.8 s  | 0.04 s |
| 3,000    | 16.0 s | 0.10 s |
| 5,600    | 46.7 s | 0.25 s |

The regroup still runs after a fetch that changed nothing. A story keeps the last score it got when it leaves the 7-day window, so skipped runs would leave it with a score that is too high for its age. The reason is noted in `backend/src/collect/queue.ts`.

Tests: `backend/test/rank.test.ts` compares the result with a plain every-pair version on 40 random sets, and groups 3,000 articles within a second.
