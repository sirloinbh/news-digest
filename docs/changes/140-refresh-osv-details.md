# 140: fetch old OSV details again

- `security-deps/store.ts`: besides ids without details, the daily check reads again the details of open findings that have no rating or no CVE id after 20 hours, and all others after 7 days, within the same 60 per run. Missing ones come first, then the oldest.
- A refreshed rating or CVE id reaches "Needs a fix now" and the push like any other.
- Test: `security-critical.test.ts` (database).
