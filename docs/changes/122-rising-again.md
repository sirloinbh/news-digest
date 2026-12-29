# Let a repository rise more than once (#122)

A repository is one article whose publish time was fixed at its first sighting. A later star gain only changed the score of an article outside the 7-day window, so the repository never came back to the Developer tab.

- `backend/src/collect/types.ts`: an adapter can say `recurring`. Only `github-rising` does.
- `backend/src/collect/store.ts`: a known item of such a source gets the new title and publish time when its old time has left the 7-day window. Inside the window it keeps them, so a repository that gains stars every day ages like any story and can return after a week.
- `backend/src/collect/sources/github-rising.ts`: the publish time is the time of the run. It was the last push, and one more than a week ago left a rising repository out of the feed.
- The story keeps its id, so its bookmark, read mark and summary stay.

This was preferred to a dated key (repository plus week), which would make a new story every week for the same link and split it from the articles of other sources.

Test: `backend/test/collect.test.ts`.
