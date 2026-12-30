# Memory limits and the deployed commit (#202)

- `compose.yaml`: `api` 512 MB, `db` 256 MB, `web` 64 MB, each with the same amount of swap on top (project-standards `docs/conventions/containers.md`, project-standards#1931). A limit reserves nothing; it stops one container from taking the memory of the other apps on the server.
- `compose.yaml` passes `APP_COMMIT` and `/api/health` answers with `healthBody()`, so the deployed commit is visible after a deploy.
- `docs/deployment.md`: no fixed number of apps on the server any more.
- `.env.example`: the `AI_SERVICE_TOKENS` entry also names mock-trading, because the holdings on the Economy tab are read from it (`backend/src/economy/holdings.ts`).

To undo: revert this pull request; the next deploy removes the limits.
