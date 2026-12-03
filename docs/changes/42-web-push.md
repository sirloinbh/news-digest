# Web Push for high job matches and critical findings (#42)

News digest adopts the shared Web Push module of project-standards (`features.webPush`, docs/web-push.md).

- **Delivery:** the shared `web-push` package (4.0.0, exact; `@types/web-push` 3.6.4) is installed in the backend. `backend/src/push.ts` builds the sender from `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT`; without all three push is off and the jobs mark nothing.
- **What is sent:** one message per run. A single item is announced by itself (`Job match 95%: <title>`, `Critical: <package and CVE>`), several by count and the first three titles. The message opens `/jobs` or `/security`.
- **Delivered means a device received it.** `highMatchNotifier` and `criticalNotifier` return the ids only when at least one subscribed device got the message. With no device, or a failed send, the items keep an empty `notified_at` and the next run tries again (`matchQueue` and `criticalQueue` already mark only what was returned).
- **Routes:** `GET /api/push/config`, `PUT` and `DELETE /api/push/subscription`, `POST /api/push/test` (shared module, behind the sign-in). Entries are in `openapi.ts` and `docs/openapi.json`.
- **Table:** migration `020_push_subscriptions.sql`.
- **Screen:** a bell button in the top bar (`pages/push/push-control.tsx`) turns notifications on or off for this browser. It is hidden where the browser cannot do push or the server has no keys.
- **Config:** `.env.example` and `compose.yaml` carry the three variables; the key pair is the shared one in SSM (`/sirloinbh/shared/web-push-vapid-*-key`).
- **Tests:** `backend/test/push.test.ts` (messages, delivered or not, gone devices removed, a fixture high match marked notified and a failed one not) and `frontend/src/pages/push/push-control.test.tsx`.

## User steps

- Generate the VAPID key pair once (`web-push generate-vapid-keys`), store it in SSM, and set `VAPID_SUBJECT` in the server `.env`.
- Open the app on each device and press the bell.

## Notes

- `web-push` 4 is ESM with named exports, so the import is `import * as webpush from 'web-push'` (docs/web-push.md in project-standards shows the default import of 3.x).
