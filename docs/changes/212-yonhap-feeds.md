# Yonhap instead of the feeds that refuse the server (#212)

Hankyung Economy, Hankyung Stocks and Woowahan Tech answered 403 on every run, and nothing was ever stored from them. Both sites refuse automated readers, and the app does not go around that. Decided by the owner on 2027-01-02.

- **Off:** `hankyung-economy`, `hankyung-finance` and `woowahan`. Woowahan gets no replacement. Their rows in `sources` stay.
- **New:** `yonhap-economy` and `yonhap-market`, each read once an hour. Terms, rate limit and attribution are in `docs/sources.md`.
- **No AI for Yonhap:** its feed and its copyright rules forbid it, so both are in `AI_BLOCKED_SOURCES`. Their stories show on the feed page and in the briefing of 07:30, and not in the written morning brief, the summaries or the AI tools. As with Naver, a story that Yonhap and Maeil both carry stays away from the AI too.
- **`SHORT_KEPT_SOURCES`** is new and holds only Naver. Until now one list stood for two rules: not for an AI, and deleted after 14 days. The second one keeps a source out of the stored briefing and from giving a story its title (`feed/store.ts`, `rank.ts`), and it does not apply to Yonhap. When Maeil has the same story, Maeil gives the title.

The terms allow personal use only. Read them again before the app opens to other users.

To undo: revert this pull request.

Tests: `backend/test/economy-news.test.ts`, `korean-feeds.test.ts`, `rank.test.ts`, `held-securities.test.ts`, `morning-brief.test.ts`.
