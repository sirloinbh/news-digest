import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';

import type { CheckState } from './check-status';
import { type CriticalItem, CriticalList } from './critical-list';

const item: CriticalItem = {
  kind: 'dependency',
  id: 1,
  repo: 'sirloinbh/workout-memo',
  title: 'left-pad 1.3.0: CVE-2026-1111',
  exploited: true,
  url: 'https://osv.dev/vulnerability/GHSA-1',
  draft: {
    title: 'security: upgrade left-pad (CVE-2026-1111)',
    body: 'Upgrade to 1.3.1 or later.',
  },
};

const checked = (hoursAgo: number, unreadRepos: string[] = []): CheckState => ({
  lastSuccessAt: new Date(Date.now() - hoursAgo * 3_600_000).toISOString(),
  unreadRepos,
});
const never: CheckState = { lastSuccessAt: null, unreadRepos: [] };

function show(critical: CriticalItem[], dependencies = checked(1), alerts = checked(1)) {
  const body = JSON.stringify({ critical, checks: { dependencies, alerts } });
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(new Response(body, { status: 200 }))),
  );
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <CriticalList />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

test('lists a critical finding with the exploited mark and its issue text', async () => {
  show([item]);
  expect(await screen.findByText('left-pad 1.3.0: CVE-2026-1111')).toBeInTheDocument();
  expect(screen.getByText('Exploited')).toBeInTheDocument();
  expect(screen.getByText('workout-memo')).toBeInTheDocument();
  expect(screen.getByText('security: upgrade left-pad (CVE-2026-1111)')).toBeInTheDocument();
  expect(screen.getByText('Upgrade to 1.3.1 or later.')).toBeInTheDocument();
});

test('says so when nothing is critical', async () => {
  show([]);
  expect(await screen.findByText('Nothing critical in my repos')).toBeInTheDocument();
});

test('shows when each check last ran, with no warning while it is recent', async () => {
  show([]);
  expect(
    await screen.findByText(/^Dependency check: last checked \d{4}-\d{2}-\d{2}/),
  ).toBeInTheDocument();
  expect(screen.getByText(/^Alert check: last checked/)).toBeInTheDocument();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

test('a check that never ran is not shown as all clear', async () => {
  show([], never);
  expect(await screen.findByRole('alert')).toHaveTextContent('Dependency check has not run yet');
  expect(screen.queryByText('Nothing critical in my repos')).not.toBeInTheDocument();
});

test('warns when a check is old or could not read a repo', async () => {
  show([], checked(30), checked(1, ['sirloinbh/study-log']));
  const [old, unread] = await screen.findAllByRole('alert');
  expect(old).toHaveTextContent('more than a day old');
  expect(unread).toHaveTextContent('Could not read: study-log.');
});
