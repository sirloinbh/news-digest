# 141: push again when a resolved critical finding returns

- `security-deps/store.ts` and `security-alerts/store.ts`: a row that was resolved and is seen again has its `notified_at` cleared, so the daily watch pushes it once more. A row that stays open keeps it.
- Rows already stored are not changed. A finding that returned before this change stays marked as pushed.
- Test: `security-critical.test.ts` (database).
