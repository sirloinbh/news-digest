# Push the morning briefing (#51)

- `briefingNotifier` (backend/src/push.ts) sends one Web Push per briefing: "Morning briefing" with the top story of each topic, opening `/briefing`. It uses the shared push module from #42.
- `server.ts` passes it to `briefingQueue`. Without VAPID keys nothing is pushed and the briefing is only stored.
- A delivered push (at least one device) sets `notified_at`; a failed one throws so the job retries, and a notified briefing is never sent again. A briefing with no story sends nothing and counts as delivered.
- Tests: message text and url, delivered / no device / failed / empty (backend/test/push.test.ts); the retry and once-only rules were already covered in briefing.test.ts.
