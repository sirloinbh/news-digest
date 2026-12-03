# Collect DART disclosures and ECOS indicators (#29)

- `backend/src/collect/sources/dart.ts`: `dartDisclosures(key)` reads the last three days of "major matters" reports (type B) of listed companies from the DART OpenAPI. Title (`company report`), a link to the disclosure on dart.fss.or.kr and the date are kept; the source row is `dart-disclosures`, tagged `economy` and `disclosure`, and listed under the economy topic. It is added in `server.ts` only when `DART_API_KEY` is set.
- `backend/src/economy/`: `ecos.ts` fetches the base rate (722Y001), KRW per USD (731Y001) and consumer prices (901Y009) from ECOS; `store.ts` keeps them in `economy_indicators` (migration 018) and reads one card per indicator with the latest value and the change from the one before; `queue.ts` is the weekday 09:20 job `economy-indicators` (skips with a log line without `ECOS_API_KEY`); `routes.ts` serves `GET /api/economy/indicators`.
- Frontend: the Economy tab shows three indicator cards above the stories (`indicators-panel.tsx`); disclosures show as stories.
- Neither key is ever part of an error: `Http.get` reports the host only, and DART and ECOS answers are reported by status code.
- `.env.example` and `compose.yaml`: `DART_API_KEY` and `ECOS_API_KEY`, SSM paths `/sirloinbh/shared/dart-api-key` and `/sirloinbh/shared/ecos-api-key`. User step: a DART key if it is not in SSM yet (the ECOS key already exists for mock-trading; confirm its path).
- Tests: `backend/test/economy-indicators.test.ts`, `frontend/src/pages/feed/indicators-panel.test.tsx`.
