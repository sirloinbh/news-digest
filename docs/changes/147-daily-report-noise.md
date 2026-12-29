# Keep recovered retries out of the daily report (#147)

The daily report fails on any error line. The queues wrote one for every failed attempt, also when the retry worked, and the briefing failed every morning while no device was subscribed.

- The article, job posting, advisory, job match and holdings queues log a failed attempt as a warning. The shared job runner writes the error line when a job has no retry left or cannot be retried.
- `backend/src/push.ts`, `backend/src/briefing/queue.ts`: the briefing push says `delivered`, `no-device` or `failed`. With no subscribed device the job ends without an error and without retries, and the briefing stays on its page. A failed send is a warning while a retry is left.
- Job match and critical pushes keep their error line: their jobs do not retry a failed send, so that line is the only sign.

Tests: `backend/test/collect.test.ts`, `backend/test/briefing.test.ts`, `backend/test/push.test.ts`.
