# Do not read Node.js as JavaScript in the job match (#134)

The alias `js` matched after a dot, so Node.js, React.js or Next.js also earned the points of JavaScript. A "Node.js engineer" could score 90 instead of 45 and trigger a push.

- `backend/src/jobs-postings/match.ts`: `js` and `ts` no longer match right after a dot. `JS/TS`, `(JS)` and a `js` tag still count.

Scores are computed again by the daily match run, so stored ones correct themselves.

Test: `backend/test/match.test.ts`.
