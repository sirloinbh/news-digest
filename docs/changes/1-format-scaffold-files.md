# Format the scaffolded app files (#1)

- The first `npm run check` in CI failed at `format:check`: ten scaffold files were not Prettier-formatted (README, docs, `server.ts`, `openapi.ts`, two backend tests, `app.tsx`).
- Ran Prettier on those files. No content changed except whitespace and line wrapping.
- None of the files is centrally managed (`.standards/manifest.json`), so this does not conflict with sync.
- Result: `prettier --check .` passes; full `npm run check` result is in PR #33.
- Also pinned `playwright-core` to 1.63.0 with `overrides` (as mock-trading does): `@axe-core/playwright` pulled 1.65.2, so `tsc -p e2e/tsconfig.json` failed with a duplicate `Page` type.
