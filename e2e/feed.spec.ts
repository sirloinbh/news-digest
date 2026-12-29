import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

test('the feed page loads, reaches the API and has no accessibility violations', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Feed' })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Server connected' })).toBeVisible();
  const result = await new AxeBuilder({ page }).analyze();
  expect(result.violations).toEqual([]);
});

test('the feed page fits a 360px wide phone screen', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto('/');
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(360);
});

for (const size of [
  { width: 390, height: 844 },
  { width: 1440, height: 900 },
]) {
  test(`Show more reaches the last story and keeps the focus at ${size.width}px`, async ({
    page,
  }) => {
    const limits: number[] = [];
    await page.route(/\/api\/feed\?/, async (route) => {
      const params = new URL(route.request().url()).searchParams;
      const limit = Number(params.get('limit'));
      const offset = Number(params.get('offset') ?? 0);
      limits.push(limit);
      const items = Array.from({ length: Math.max(0, Math.min(limit, 140 - offset)) }, (_, i) => ({
        id: offset + i + 1,
        title: `Paged story ${offset + i + 1}`,
        url: `https://a.example/${offset + i + 1}`,
        summary: null,
        tags: [],
        sources: ['Hacker News'],
        hotScore: 1,
        publishedAt: '2026-12-01T00:00:00Z',
        read: false,
        bookmarked: false,
        stack: false,
        held: false,
      }));
      await route.fulfill({ json: { items } });
    });
    await page.setViewportSize(size);
    await page.goto('/');
    const more = page.getByRole('button', { name: 'Show more' });
    for (const last of [60, 90, 120]) {
      await more.click();
      const story = `Paged story ${last} (opens in a new tab)`;
      await expect(page.getByRole('link', { name: story, exact: true })).toBeVisible();
      await expect(more).toBeFocused();
    }
    await more.click();
    await expect(page.getByText('All 140 loaded')).toBeVisible();
    expect(Math.max(...limits)).toBeLessThanOrEqual(100);
    const width = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(width).toBeLessThanOrEqual(size.width);
  });
}

for (const size of [
  { width: 390, height: 844 },
  { width: 1440, height: 900 },
]) {
  test(`Mark all as read clears the Unread view and Undo brings it back at ${size.width}px`, async ({
    page,
  }) => {
    let read = false;
    await page.route(/\/api\/feed\?/, async (route) => {
      const unreadOnly = new URL(route.request().url()).searchParams.get('unread') === 'true';
      const items = [1, 2, 3].map((id) => ({
        id,
        title: `Unread story ${id}`,
        url: `https://a.example/${id}`,
        summary: null,
        tags: [],
        sources: ['Hacker News'],
        hotScore: 1,
        publishedAt: '2026-12-01T00:00:00Z',
        read,
        bookmarked: false,
        stack: false,
        held: false,
      }));
      await route.fulfill({
        json: { items: unreadOnly && read ? [] : items, loadedAt: '2026-12-30T00:00:00.000Z' },
      });
    });
    await page.route('**/api/feed/read-all', async (route) => {
      read = true;
      await route.fulfill({ json: { count: 3, readAt: '2026-12-30T00:00:05.000Z' } });
    });
    await page.route('**/api/feed/read-all/undo', async (route) => {
      read = false;
      await route.fulfill({ json: { count: 3 } });
    });
    await page.setViewportSize(size);
    await page.goto('/');
    await page.getByRole('radio', { name: 'Unread' }).click();
    await expect(page.getByRole('link', { name: /Unread story 1/ })).toBeVisible();
    const button = page.getByRole('button', { name: 'Mark all as read' });
    await button.click();
    await expect(page.getByText('Marked 3 stories as read')).toBeVisible();
    await expect(page.getByText('No stories match')).toBeVisible();
    await expect(button).toBeFocused();
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(page.getByRole('link', { name: /Unread story 1/ })).toBeVisible();
    const width = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(width).toBeLessThanOrEqual(size.width);
  });
}
