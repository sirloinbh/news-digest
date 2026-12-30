import pg from 'pg';

import { expect, test } from './support/overflow';

// #70 The screens again with rows on them: long titles, long unbroken words and long company names are what push a
// phone layout past the screen width, and an empty database never shows them. The rows use the source id `e2e-phone`
// and are removed afterwards.

const SOURCE = 'e2e-phone';
const longTitle =
  'A very long headline about distributed systems, consensus protocols and why the number of replicas matters more than anyone expected';
const longWord = 'https://example.com/' + 'verylongunbrokenpathsegment'.repeat(6);

const database = process.env.E2E_DATABASE_URL ?? process.env.TEST_DATABASE_URL;
const pool = new pg.Pool({ connectionString: database });

test.beforeAll(async () => {
  await pool.query(
    "INSERT INTO sources (id, name) VALUES ($1, 'Phone check source with a long name') ON CONFLICT (id) DO NOTHING",
    [SOURCE],
  );
  const story = await pool.query<{ id: string }>(
    'INSERT INTO stories (title, url, hot_score, source_count, published_at) VALUES ($1, $2, 90, 3, now()) RETURNING id',
    [`${longTitle} ${longWord}`, longWord],
  );
  await pool.query(
    `INSERT INTO articles (source_id, url, url_key, title, story_id, published_at, score, comments)
     VALUES ($1, $2, $3, $4, $5, now(), 120, 45)`,
    [SOURCE, longWord, 'e2e-phone/' + longWord, longTitle, story.rows[0].id],
  );
  await pool.query(
    `INSERT INTO job_postings (source_id, external_id, url, title, company, location, experience, posted_at, match_score, match_skills)
     VALUES ($1, 'phone-1', $2, $3, $4, 'Seoul Gangnam-gu Teheran-ro very long address line', '3 to 5 years', now(), 85, '["typescript", "node"]'::jsonb)`,
    [
      SOURCE,
      longWord,
      longTitle,
      'A company with an extraordinarily long registered name Co., Ltd.',
    ],
  );
  await pool.query(
    `INSERT INTO security_advisories (source_id, advisory_id, cve_id, title, severity, cvss, url, published_at, packages)
     VALUES ($1, 'phone-1', 'CVE-2026-0001', $2, 'critical', 9.8, $3, now(), '["a-package-with-a-very-long-name-for-the-phone@1.2.3"]'::jsonb)`,
    [SOURCE, longTitle, longWord],
  );
});

test.beforeAll(async () => {
  await pool.query(
    `INSERT INTO deep_reads (url, week, title, author, reading_minutes, notes)
     VALUES ($1, date_trunc('week', now())::date, $2, 'An author with a long name', 12, '## Summary\n\nText.')`,
    [`${longWord}/${SOURCE}`, longTitle],
  );
});

test.afterAll(async () => {
  await pool.query('DELETE FROM deep_reads WHERE url = $1', [`${longWord}/${SOURCE}`]);
  await pool.query('DELETE FROM articles WHERE source_id = $1', [SOURCE]);
  await pool.query('DELETE FROM stories WHERE title LIKE $1', [`${longTitle}%`]);
  await pool.query('DELETE FROM job_postings WHERE source_id = $1', [SOURCE]);
  await pool.query('DELETE FROM security_advisories WHERE source_id = $1', [SOURCE]);
  await pool.query('DELETE FROM sources WHERE id = $1', [SOURCE]);
  await pool.end();
});

const screens = [
  { path: '/', heading: 'Feed' },
  { path: '/briefing', heading: 'Briefing' },
  { path: '/deep-read', heading: 'Deep read' },
  { path: '/jobs', heading: 'Jobs' },
  { path: '/security', heading: 'Security' },
];

for (const { path, heading } of screens) {
  test(`the ${heading} screen with long rows fits the screen`, async ({ page }) => {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
    await page.waitForLoadState('networkidle');
    const width = page.viewportSize()?.width ?? 0;
    const outside = await page
      .locator('button:visible, a[href]:not([href^="#"]):visible, input:visible, select:visible')
      .evaluateAll(
        (elements, limit) =>
          elements
            .map((element) => ({
              name: (element.getAttribute('aria-label') ?? element.textContent ?? '')
                .trim()
                .slice(0, 50),
              left: Math.round(element.getBoundingClientRect().left),
              right: Math.round(element.getBoundingClientRect().right),
            }))
            .filter((control) => control.left < 0 || control.right > limit),
        width,
      );
    expect(outside, 'controls that stick out of the screen').toEqual([]);
  });
}

/** The narrowest a title may get. A phone row is about 310px wide inside its padding. */
const MIN_TITLE_WIDTH = 280;

for (const { path, list, beside } of [
  // A posting with every badge and the Save button.
  { path: '/jobs', list: 'Open postings', beside: ['Match 85', 'New', 'Save to applications'] },
  { path: '/security', list: 'Advisories', beside: ['critical 9.8'] },
]) {
  test(`a row of ${list} keeps a readable title next to its badges`, async ({ page }) => {
    await page.goto(path);
    const row = page
      .getByRole('list', { name: list })
      .getByRole('listitem')
      .filter({ hasText: longTitle });
    for (const text of beside) await expect(row.getByText(text, { exact: true })).toBeVisible();
    const box = await row.getByRole('link').first().boundingBox();
    expect(box?.width).toBeGreaterThanOrEqual(MIN_TITLE_WIDTH);
  });
}

test('the Security screen shows my repos above a short list of advisories', async ({ page }) => {
  await page.route('**/api/security/advisories*', async (route) => {
    const advisories = Array.from({ length: 200 }, (_, i) => ({
      id: i + 1,
      source: 'GitHub Advisory Database',
      advisoryId: `GHSA-${i + 1}`,
      cveId: null,
      title: `${longTitle} ${i + 1}`,
      severity: 'high',
      cvss: 8.1,
      url: 'https://a.example/advisory',
      publishedAt: '2026-12-01T00:00:00Z',
      packages: [],
      exploited: false,
      affects: [],
    }));
    await route.fulfill({ json: { advisories } });
  });
  await page.goto('/security');
  const rows = page.getByRole('list', { name: 'Advisories' }).getByRole('listitem');
  await expect(rows).toHaveCount(20);
  await page.waitForLoadState('networkidle');
  const top = async (name: string) =>
    (await page.getByRole('heading', { level: 2, name, exact: true }).boundingBox())?.y ?? 0;
  expect(await top('My repos')).toBeLessThan(await top('Advisories'));
  const more = page.getByRole('button', { name: 'Show more' });
  await more.click();
  await expect(rows).toHaveCount(40);
  await expect(more).toBeFocused();
});
