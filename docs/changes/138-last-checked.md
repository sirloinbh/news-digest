# 138: show when each security check last ran

| File                                                               | Change                                                                                |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------- |
| `database/migrations/025_security_checks.sql`                      | One row per check: last saved run and the repos it could not read                     |
| `backend/src/security-alerts/checks.ts`, both `queue.ts`           | A run that saved its results records itself                                           |
| `backend/src/security-feeds/routes.ts`, `security-alerts/store.ts` | The alerts, dependencies and critical answers carry the state (the alert AI tool too) |
| `frontend/src/pages/security/`                                     | "Last checked", "has not run yet", and a warning after 26 hours or for an unread repo |

- A run that could read no repo, or that stopped before saving, records nothing, so the last success grows old.
- The screen says "has not run yet" until the first run after deploy (06:10 and 06:40).
- Tests: queue and route tests (database), and the panel tests for never run, fresh and stale.
