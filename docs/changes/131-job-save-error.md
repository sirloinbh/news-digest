# Report a failed job save clearly (#131)

When shared-ai rejected the service token, the save route passed its 401 to the browser. The browser reads a 401 as the end of the session, so a wrong token looked like a sign-out. Other failures wrote their message behind the open dialog.

- `backend/src/jobs-postings/save.ts`: no status of shared-ai is passed on. 401, 403 and other refusals become 502; 429, 503 and no answer become 503; an answer the app cannot read becomes 502. The message says what to check and never holds the token.
- `frontend/src/pages/jobs/jobs-page.tsx`: the reason of a failed save is shown inside the dialog, which stays open for another try. A saved posting is confirmed with a toast. After the dialog closes, focus goes to the posting's row, because the Save button is gone after a save.

Tests: `backend/test/jobs-save.test.ts`, `frontend/src/pages/jobs/jobs-page.test.tsx`.

Browser check (Chrome, 390×844 and 1440×900, 30 postings, a stand-in for shared-ai): with a 401 the page stays on `/jobs` and the reason is readable in the dialog. A second try that succeeds shows the toast and the Saved badge, focus is on the posting's row, and nothing scrolls sideways.
