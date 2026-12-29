# Show story and advisory dates as the Seoul day (#125)

The feed and the security page cut the day out of a UTC timestamp, so everything published between 00:00 and 09:00 in Seoul, and every DART and CISA item (stored at Seoul midnight), showed the day before.

- `frontend/src/day.ts`: `dayOf` gives the Asia/Seoul day of a timestamp. Both pages use it.

Tests: `frontend/src/day.test.ts`, `feed-page.test.tsx`.
