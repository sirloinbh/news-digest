import { expect, test } from './support/overflow';

// #128 The top bar as a signed-in visitor sees it. The e2e server runs without the sign-in, and the account menu shows
// only on the app's own address, so this page is opened there with every request answered by the local server.
const APP = 'https://news-digest.daysofme.com';

test('the top bar of a signed-in visitor fits the screen', async ({ page, baseURL }) => {
  await page.route(`${APP}/**`, async (route) => {
    const { pathname, search } = new URL(route.request().url());
    if (pathname === '/api/me') {
      await route.fulfill({
        json: { user: { id: 'e2e', name: 'Phone User', email: 'phone@example.com', plan: 'free' } },
      });
      return;
    }
    await route.fulfill({ response: await route.fetch({ url: `${baseURL}${pathname}${search}` }) });
  });
  await page.goto(`${APP}/`);
  const bar = page.getByRole('banner');
  await expect(bar.getByRole('button', { name: 'Account menu for Phone User' })).toBeVisible();
  const width = page.viewportSize()?.width ?? 0;
  const controls = await bar.locator('button:visible, a:visible').evaluateAll((elements) =>
    elements.map((element) => {
      const box = element.getBoundingClientRect();
      return {
        name: element.getAttribute('aria-label') ?? element.textContent,
        left: Math.round(box.left),
        right: Math.round(box.right),
      };
    }),
  );
  expect(controls.filter(({ left, right }) => left < 0 || right > width)).toEqual([]);
});
