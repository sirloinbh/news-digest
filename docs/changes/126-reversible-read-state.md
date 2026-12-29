# Make the read state of a story reversible (#126)

A right-click on a story link marked it read, a read story could not be marked unread, and a failed read or bookmark change said nothing.

- `frontend/src/pages/feed/story-state.ts`: one hook for the read and bookmark change. It refreshes every feed list and shows an error toast when the change failed. Only a click and the middle button count as opening a link.
- `frontend/src/pages/feed/feed-page.tsx`: each row has a button to mark the story read or unread. On a phone it stands above the bookmark button, so the text keeps its width.
- `frontend/src/pages/briefing/briefing-page.tsx`: opening a story marks it read in the feed. A story that the feed no longer holds is left alone.

Tests: `feed-page.test.tsx`, `briefing-page.test.tsx`.
