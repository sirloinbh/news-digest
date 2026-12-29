# Page the feed with offset (#123)

Show more asked for a longer list each time and broke at 120 stories, because the API answers at most 100. The feed now loads pages of 30 with `offset`.

| File                                         | Change                                                                                 |
| -------------------------------------------- | -------------------------------------------------------------------------------------- |
| `frontend/src/pages/feed/feed-page.tsx`      | Pages of 30 (`useInfiniteQuery`), each story listed once; the shared `LoadMore` button |
| `frontend/src/pages/feed/feed-page.test.tsx` | Paging past 100, a moved story, a failed page, typing a search                         |
| `e2e/feed.spec.ts`                           | Show more to the last story at 390×844 and 1440×900, with the focus kept               |

- The rows and the button stay on screen while a page loads. If the page fails, the message shows under the rows with "Try again".
- The search waits 300 ms after the last letter and keeps the old rows until the answer arrives. Another tab or view still shows the loading placeholder, because its rows differ in kind.
- A read or bookmark change refreshes every loaded page; other tabs and views refresh when they are opened again.
- The managed `lib/query.ts` is unchanged: the page uses the query library directly, so no central change was needed.
