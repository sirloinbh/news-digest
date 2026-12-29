# Say when the notification test reached no device (#172)

The test button always said "A test notification was sent". The server answers 200 with `{ sent, removed, failed }` also when no device was reached, so a broken subscription looked fine.

- `frontend/src/pages/push/push-control.tsx`: an error when no device was reached, and an error with both counts when some were missed. The wording is the one of home.

Tests: `frontend/src/pages/push/push-control.test.tsx`.
