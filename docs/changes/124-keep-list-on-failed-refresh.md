# Keep the loaded list when a refresh fails (#124)

`app.tsx` made a plain `QueryClient`, so the shared settings (30 s fresh time, one retry only for network and 5xx errors) were not used. Every screen except the feed list also replaced its content with the error of a failed background refresh.

- `frontend/src/app.tsx`: uses `createQueryClient()`.
- `frontend/src/components/query-result/`: `QueryResult` shows the full failure only while there is no data. After that the content stays, with a "Could not refresh" notice and a retry above it. Jobs, filters, briefing, security, indicators and feed settings use it.
- `frontend/src/pages/jobs/jobs-page.tsx`: a save refreshes every posting list (open, closed, both orders), because a list now counts as fresh for 30 s. The feed already refreshed all of its lists.

Tests: `query-result.test.tsx`, `jobs-page.test.tsx`.
