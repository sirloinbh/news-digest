# project-standards#1355 The read tools of news-digest for shared-ai

- `backend/src/ai-tools.ts` now has the four read tools the card lists: `list_top_stories` (topic, optional search, up to 30), `list_job_postings` (open or closed, newest or best match, up to 30), `list_security_alerts` (the dashboard of open alerts in my repos) and `today_summary` (#7). They reuse the app's own query functions (`listFeed`, `listPostings`, `readDashboard`), so a tool and the screen cannot drift apart. Every input has defaults and bounds; shared-ai lists them from `/internal/tools` (served when `AI_TOOLS_PUBLIC_KEY` is set).
- Each call writes an audit row through the managed `standard/tools.ts`, and needs the scope `news-digest:read`.
- Still open on #1355 and not code: the server side (the shared-ai service token and `AI_TOOLS_PUBLIC_KEY` in SSM, #1356), and the e2e smoke of the AI shell with a tool call, which needs shared-ai in the stack.
- Tests (`backend/test/ai-tools.test.ts`): names, read access, JSON Schema, defaults and bounds.
