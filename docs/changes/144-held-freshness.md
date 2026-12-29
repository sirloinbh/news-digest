# Pin held-security stories only while they are fresh (#144)

Stories that name a security I hold came before every other story on the Economy tab, whatever their age. Stories are never deleted, so old held headlines would fill the first page and the top 3 of the briefing.

- `backend/src/feed/store.ts`: a held story comes first only for 48 hours after it was published. After that its score decides, and the score halves every 12 hours. The "Held" badge stays.
- `backend/src/briefing/store.ts`: the Economy part of the briefing (and of the `today_summary` tool) uses only stories of the last 48 hours. It can have fewer than 3 stories. Only when there is no fresh story at all does it show older ones.
- This changes the ordering rule of [#31](31-held-securities.md).

Test: `backend/test/held-securities.test.ts`.
