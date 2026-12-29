# Keep the API running when a VAPID value is malformed (#146)

A typo in a VAPID key or subject threw while the server was starting, so an optional setting stopped the whole API. A rollback with the same `.env` stopped too.

`backend/src/push.ts` now catches the error, logs one line (`push_config_invalid`, level error) and leaves push off, as if the keys were not set. The line names the three settings and never their values.

Test: `backend/test/push.test.ts` (subject without a scheme, malformed public key, malformed private key).
