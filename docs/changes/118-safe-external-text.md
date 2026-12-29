# Clean and cut external text safely (#118)

Titles from other sites were cut in the middle of an emoji, which PostgreSQL refuses in the jsonb value that holds a whole run, so one title lost every item of that run. Tags were removed with a regex that needs seconds for a long run of `<` characters, and the jobs share the process with the API.

- `backend/src/collect/text.ts`: `clipText` and `clipHtml` read at most 10,000 characters of a field, remove tags in one pass, collapse white space, never leave half of an emoji and drop U+0000.
- Every article, job posting, advisory, dependency and repo alert adapter uses them, for titles and for the author and tags that come from the same answer. Hacker News and the CISA list, which did not cut titles, now cut them at 300.
- A `<` that is never closed stays in the title (`x < y`).

Tests: `backend/test/text.test.ts`, and a database test in `backend/test/collect.test.ts`.
