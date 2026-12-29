# Filters hide postings and never close them (#133)

The region and experience filters dropped postings before they were saved, and a complete run then closed every stored posting it had not refreshed. After a filter change, open postings were shown as closed by the employer.

- **Decision:** the filters apply when postings are listed, not when they are collected. A changed filter works at once and can be undone. The other option, closing by the unfiltered answer but still collecting with the filters, would have left postings outside the new filter in the list.
- `backend/src/jobs-postings/store.ts`: the list (open and closed) and the high matches that are pushed read through the filters. A posting without a region or experience is shown, and Hacker News posts are never hidden, as before.
- `database/migrations/030_posting_found_by.sql`: `found_by`, the keywords that found a posting. Removing a keyword hides its postings. They are closed only by a complete run that searched one of those keywords, or by their deadline.
- The Jobs page says what the filters do, and refreshes the list after a save.

Tests: `backend/test/jobs-postings.test.ts`.
