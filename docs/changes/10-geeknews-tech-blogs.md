# #10 Collect GeekNews and Korean tech blog posts from RSS

- `backend/src/collect/sources/korean-feeds.ts`: the feed list (the config the card asks for) and `feedAdapter`, which builds one adapter per feed on the shared RSS and Atom parser: GeekNews (hourly), Toss Tech, Naver D2, Woowahan and LINE Engineering (every three hours, staggered). Each has its own queue and cron. Kakao Tech was already on (#3).
- Only the title, link, author, date and categories are kept; the parser drops `content:encoded` and every other body (rules in `docs/sources.md`; the rows for these feeds say Use with conditions: title, link and short description only). A feed that answers 304 is skipped, and a page that is not a feed fails the run like any other source.
- GeekNews' feed carries no points, so its items have no score and rank by freshness and by other sources carrying the same story; that is the "points where available" case of the card.
- The ids are listed under no other feed topic (`feed/topics.ts`), so the posts show on the Developer tab, with the Korean title as the story title.
- Tests use fixtures only (`backend/test/korean-feeds.test.ts`): fields, tracking parameters, the body being dropped, Atom authors, 304, a non-feed answer and the list itself.
