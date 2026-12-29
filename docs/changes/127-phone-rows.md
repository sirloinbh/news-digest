# Give row titles the full width on phones (#127)

The text column of a row shared one line with its badges and buttons. At 375px a posting with a match score, New and Save kept 159px for its title, and an advisory 213px (measured with the new e2e check). The skills behind a match score were only in a hover tooltip, which touch and keyboard users cannot open.

- `frontend/src/components/record-row/`: `RecordRow` puts the text on its own line on phones, with the badges and buttons wrapping below. From 640px they stand beside the text and take at most half of the row. Postings, advisories, news, dependency findings and alerts use it; the critical findings use the same widths.
- `frontend/src/pages/jobs/jobs-page.tsx`: the matched skills are a visible line on the posting.

Tests: `e2e/phone-screens-data.spec.ts` (titles at least 280px wide next to their badges), `jobs-page.test.tsx`.
