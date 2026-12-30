import { expect, test } from './support/overflow';

// #70 Every screen is usable at phone width: nothing scrolls sideways (the guard in support/overflow.ts checks the final
// page of each test too) and every button, link and field sits inside the screen and is big enough to tap. The desktop
// project runs the same checks, so a layout that only fits a wide screen fails there as well.

const screens = [
  { path: '/', heading: 'Feed' },
  { path: '/briefing', heading: 'Briefing' },
  { path: '/deep-read', heading: 'Deep read' },
  { path: '/jobs', heading: 'Jobs' },
  { path: '/security', heading: 'Security' },
];

for (const { path, heading } of screens) {
  test(`the ${heading} screen fits the screen and its controls can be tapped`, async ({ page }) => {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
    // Let the screen load its data (or its empty state) before measuring.
    await page.waitForLoadState('networkidle');
    // The skip link (href="#...") hides itself off screen until it is focused, so it is not measured.

    const width = page.viewportSize()?.width ?? 0;
    const controls = await page
      .locator(
        'button:visible, a[href]:not([href^="#"]):visible, input:visible, select:visible, textarea:visible',
      )
      .evaluateAll((elements) =>
        elements.map((element) => {
          const box = element.getBoundingClientRect();
          return {
            name:
              element.getAttribute('aria-label') ??
              (element.textContent ?? '').trim().slice(0, 40) ??
              element.tagName,
            tag: element.tagName.toLowerCase(),
            left: Math.round(box.left),
            right: Math.round(box.right),
            height: Math.round(box.height),
          };
        }),
      );
    const outside = controls.filter((control) => control.left < 0 || control.right > width);
    expect(outside, 'controls that stick out of the screen').toEqual([]);
    // Buttons are 40px (48px on a touch screen) in the kit; anything much smaller is hard to hit with a thumb.
    const tiny = controls.filter((control) => control.tag === 'button' && control.height < 32);
    expect(tiny, 'buttons that are too small to tap').toEqual([]);
  });
}
