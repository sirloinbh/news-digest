# AI tool call test (project-standards#1355)

`backend/test/ai-tools-call.test.ts` runs a call signed like shared-ai's through the real app, routes and database, so the part of the AI path that needs no deployed shared-ai is checked in CI:

- an Ed25519 key pair is generated in the test; the app gets only the public half (`toolsPublicKey`), as on the server;
- `GET /internal/tools` lists the four read tools with the scope `news-digest:read`;
- `list_top_stories` returns the fixture story, `today_summary` answers, and an `audit_log` row for the AI client is written;
- refused: no token (401), a token for another tool (401), a token without the read scope (403), a reused token (401);
- without the public key the tool routes are not served (404).

Not covered here, because it needs the deployed stack (#1356): the sign-in redirect against a real shared-auth, and the AI shell panel answering a question through shared-ai. The shell button is hidden on a local or IP address by design (`aiOrigin`), so a browser test on `127.0.0.1` cannot show it.
