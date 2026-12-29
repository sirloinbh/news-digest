# Move the push buttons out of the phone top bar (#128)

Measured at 375px as a signed-in visitor: the top bar ended at 384px without any push button, so the page scrolled sideways, and each of the two push buttons added 52px.

- `frontend/src/pages/push/push-control.tsx`: the toggle and the test button are a "Push notifications" block with text buttons at the end of the feed.
- `frontend/src/app.tsx`: `navigation="adaptive"`, as the other apps use. On a phone the four pages are tabs at the bottom and the menu button leaves the top bar, which then ends at 328px. From 768px a navigation rail and from 1280px the sidebar show, as the shared shell does it.

The shared shell still overflows at 375px for an app that keeps the default navigation: sirloinbh/project-standards#1907.

Tests: `e2e/top-bar.spec.ts` (signed-in top bar, phone and desktop), `push-control.test.tsx`.
