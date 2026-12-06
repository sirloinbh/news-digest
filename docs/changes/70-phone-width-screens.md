# Every screen fits a phone (#70)

The mobile e2e project (375 px, touch) runs in CI since news-digest#77, but the only spec that ran there was the feed page with an empty database. Two specs now cover all four screens (Feed, Briefing, Jobs, Security):

| File                             | What it checks                                                                                                                                                             |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `e2e/phone-screens.spec.ts`      | Each screen loads; no control sticks out of the viewport; no button is smaller than 32 px; the page does not scroll sideways (the guard in `support/overflow.ts`)          |
| `e2e/phone-screens-data.spec.ts` | The same screens with long rows seeded in the database (a long headline with an unbroken 160-character link, a long company name, a long package name), removed afterwards |

Both run in the desktop and the mobile project. The skip link (`href="#..."`) hides itself off screen until it is focused, so it is not measured.

The data spec found one real bug: a feed headline containing a long unbroken word made the row about 1300 px wide, because the link in the flex row could not shrink or break. `feed-page.tsx` gives the link `min-w-0 wrap-anywhere` and the summary `wrap-anywhere`.

## Tests

The e2e specs run in CI only (no local Playwright, memory). Lint, format and the e2e tsc project pass locally.
