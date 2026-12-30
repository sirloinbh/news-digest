import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';

import type { SecurityBriefData } from './security-brief';
import { type Advisory, type News, SecurityPage } from './security-page';

const advisory = (over: Partial<Advisory>): Advisory => ({
  id: 1,
  source: 'GitHub Advisory Database',
  advisoryId: 'GHSA-1',
  cveId: 'CVE-2026-0001',
  title: 'Prototype pollution in left-pad',
  severity: 'critical',
  cvss: 9.8,
  url: 'https://github.com/advisories/GHSA-1',
  publishedAt: '2026-12-01T00:00:00Z',
  packages: [{ ecosystem: 'npm', name: 'left-pad', range: '< 1.3.1', fixed: '1.3.1' }],
  exploited: true,
  affects: [],
  ...over,
});
const news = (over: Partial<News>): News => ({
  id: 1,
  source: 'The Hacker News',
  title: 'Flaw CVE-2026-7777 exploited',
  url: 'https://news.example/1',
  publishedAt: null,
  cveIds: ['CVE-2026-7777'],
  ...over,
});

const check = { lastSuccessAt: new Date().toISOString(), unreadRepos: [] };

function renderPage(handler: (url: string) => unknown, brief: SecurityBriefData | null = null) {
  const calls: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string) => {
      calls.push(url);
      return Promise.resolve(
        new Response(
          JSON.stringify(
            url.includes('/security/brief')
              ? { brief }
              : url.includes('/critical')
                ? { critical: [], checks: { dependencies: check, alerts: check } }
                : url.includes('/alerts')
                  ? { totals: {}, repos: [], trend: [], unreadable: [], check }
                  : url.includes('/dependencies')
                    ? { check, ...(handler(url) as object) }
                    : handler(url),
          ),
          { status: 200 },
        ),
      );
    }),
  );
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <SecurityPage />
    </QueryClientProvider>,
  );
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

test('shows advisories with severity, the exploited mark and the fix, and the news with CVE ids', async () => {
  renderPage((url) =>
    url.includes('/news')
      ? { news: [news({})] }
      : url.includes('/dependencies')
        ? {
            repos: [
              {
                repo: 'sirloinbh/workout-memo',
                findings: [
                  {
                    package: 'left-pad',
                    version: '1.3.0',
                    dev: false,
                    osvId: 'GHSA-1',
                    summary: 'Prototype pollution',
                    severity: 'high',
                    cveId: 'CVE-2026-0001',
                    url: 'https://osv.dev/vulnerability/GHSA-1',
                  },
                ],
              },
            ],
          }
        : {
            advisories: [
              advisory({ affects: ['sirloinbh/workout-memo'] }),
              advisory({
                id: 2,
                title: 'Odd one',
                severity: 'unknown',
                cvss: null,
                exploited: false,
                cveId: null,
                packages: [],
              }),
            ],
          },
  );
  expect(await screen.findByText('Prototype pollution in left-pad')).toBeInTheDocument();
  expect(screen.getByText('critical 9.8')).toBeInTheDocument();
  expect(screen.getByText('Exploited')).toBeInTheDocument();
  expect(screen.getByText(/left-pad \(fixed in 1\.3\.1\)/)).toBeInTheDocument();
  expect(screen.getByText('Severity unknown')).toBeInTheDocument();
  expect(screen.getByText('Affects workout-memo')).toBeInTheDocument();
  expect(await screen.findByRole('link', { name: /left-pad 1.3.0/ })).toBeInTheDocument();
  expect(screen.getByText(/CVE-2026-0001 · Prototype pollution/)).toBeInTheDocument();
  expect(await screen.findByText('Flaw CVE-2026-7777 exploited')).toBeInTheDocument();
  expect(screen.getByText('CVE-2026-7777')).toBeInTheDocument();
});

test('the severity filter asks the server for one level', async () => {
  const calls = renderPage((url) =>
    url.includes('/news')
      ? { news: [] }
      : url.includes('/dependencies')
        ? { repos: [] }
        : { advisories: [] },
  );
  expect(await screen.findByText('No advisories yet')).toBeInTheDocument();
  expect(await screen.findByText('No security news yet')).toBeInTheDocument();
  expect(await screen.findByText('No known vulnerabilities in my repos')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('radio', { name: 'High' }));
  await waitFor(() => expect(calls.some((url) => url.includes('severity=high'))).toBe(true));
});

test('my repos stand above the advisories, which show 20 rows until expanded', async () => {
  const advisories = Array.from({ length: 45 }, (_, i) =>
    advisory({ id: i + 1, title: `Advisory ${i + 1}` }),
  );
  renderPage((url) =>
    url.includes('/news')
      ? { news: [] }
      : url.includes('/dependencies')
        ? { repos: [] }
        : { advisories },
  );
  const rows = async () =>
    within(await screen.findByRole('list', { name: 'Advisories' })).getAllByRole('listitem');
  expect(await rows()).toHaveLength(20);
  const sections = ['Needs a fix now', 'Alerts in my repos', 'My repos', 'Advisories', 'News'];
  // An empty state has a heading of its own, so only the section names are compared.
  const headings = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent ?? '');
  expect(headings.filter((name) => sections.includes(name))).toEqual(sections);
  fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
  expect(await rows()).toHaveLength(40);
  fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
  expect(await rows()).toHaveLength(45);
  expect(screen.getByText('All 45 loaded')).toBeInTheDocument();
  // Another severity starts at its first rows, also when its answer is already there.
  fireEvent.click(screen.getByRole('radio', { name: 'High' }));
  await waitFor(async () => expect(await rows()).toHaveLength(20));
  fireEvent.click(screen.getByRole('radio', { name: 'All' }));
  expect(await rows()).toHaveLength(20);
});

test('shows the private brief with its day, and says so when there is none', async () => {
  const empty = () => ({ news: [], repos: [], advisories: [] });
  renderPage(empty, {
    day: '2026-12-31',
    text: '## 먼저 할 일\n\n1. left-pad 1.3.1',
    createdAt: '2026-12-30T22:10:00.000Z',
  });
  const brief = await screen.findByRole('region', { name: 'Security brief' });
  expect(within(brief).getByText('먼저 할 일')).toBeInTheDocument();
  expect(within(brief).getByText(/Written by AI on 2026-12-31/)).toBeInTheDocument();
});

test('without a brief the page says when one is made', async () => {
  renderPage(() => ({ news: [], repos: [], advisories: [] }));
  expect(await screen.findByText(/No brief now/)).toBeInTheDocument();
});
