# Mark all stories of a topic as read (#184)

A topic can hold more than 100 unread stories, and each one needed its own click.

- `backend/src/feed/store.ts`: the conditions of the feed list are one function now, so the list and "Mark all as read" always mean the same stories: the topic, the time window and the muted words. Pages that are not loaded yet are included.
- `GET /api/feed` also returns `loadedAt`. `POST /api/feed/read-all` takes it back, so a story that came in after the list was loaded stays unread.
- `POST /api/feed/read-all/undo` makes exactly those stories unread again. They are found by the shared read time, so no id list is sent. A story that was read before stays read.
- `frontend/src/pages/feed/`: the button stands above the list in the All and Unread views. An undo in the message was chosen over a question before every use. The button is not offered for a search or the bookmarks, because it always covers the whole topic.

No migration. Tests: `backend/test/feed.test.ts` (needs `TEST_DATABASE_URL`), `frontend/src/pages/feed/feed-page.test.tsx`, `e2e/feed.spec.ts`.
