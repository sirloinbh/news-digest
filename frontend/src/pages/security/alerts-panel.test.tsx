import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';

import { type AlertsDashboard, AlertsPanel } from './alerts-panel';

const zero = { critical: 0, high: 0, medium: 0, low: 0, unknown: 0 };
const dashboard: AlertsDashboard = {
  totals: { ...zero, critical: 1, high: 1 },
  repos: [
    {
      repo: 'sirloinbh/workout-memo',
      counts: { ...zero, critical: 1, high: 1 },
      alerts: [
        {
          kind: 'secret-scanning',
          number: 3,
          severity: 'critical',
          title: 'AWS Access Key',
          location: null,
          url: 'https://github.com/o/r/security/secret-scanning/3',
          fixUrl: null,
          ageDays: 0,
        },
        {
          kind: 'dependabot',
          number: 1,
          severity: 'high',
          title: 'left-pad: Prototype pollution',
          location: 'package-lock.json',
          url: 'https://github.com/o/r/security/dependabot/1',
          fixUrl: 'https://github.com/o/r/pull/9',
          ageDays: 12,
        },
      ],
    },
  ],
  trend: [
    { day: '2026-01-01', total: 1 },
    { day: '2026-01-02', total: 2 },
  ],
  unreadable: [],
  check: { lastSuccessAt: new Date().toISOString(), unreadRepos: [] },
};

function show(body: AlertsDashboard) {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(new Response(JSON.stringify(body), { status: 200 }))),
  );
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <AlertsPanel />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

test('shows severity totals, each repo alert with its location, age and fix link, and the trend', async () => {
  show(dashboard);
  expect(await screen.findByText('AWS Access Key')).toBeInTheDocument();
  expect(screen.getByText('left-pad: Prototype pollution')).toBeInTheDocument();
  expect(screen.getByText('Dependabot · package-lock.json · 12 days old')).toBeInTheDocument();
  expect(screen.getByText('Secret scanning · today')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: /Fix pull request/ })).toHaveAttribute(
    'href',
    'https://github.com/o/r/pull/9',
  );
  expect(screen.getByText('(2 · 1 critical · 1 high)')).toBeInTheDocument();
  expect(screen.getAllByText('Open alerts, last 30 days').length).toBeGreaterThan(0);
});

test('says so when there are no open alerts', async () => {
  show({ ...dashboard, totals: zero, repos: [], trend: [] });
  expect(await screen.findByText('No open security alerts')).toBeInTheDocument();
});

test('names the lists it could not read instead of saying there are no alerts', async () => {
  show({
    ...dashboard,
    totals: zero,
    repos: [],
    trend: [],
    unreadable: [{ repo: 'sirloinbh/workout-memo', kinds: ['code-scanning', 'dependabot'] }],
  });
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'workout-memo: Code scanning, Dependabot',
  );
  expect(screen.queryByText('No open security alerts')).not.toBeInTheDocument();
});

test('shows the unread lists above the alerts that were read', async () => {
  show({ ...dashboard, unreadable: [{ repo: 'sirloinbh/a', kinds: ['secret-scanning'] }] });
  expect(await screen.findByRole('alert')).toHaveTextContent('a: Secret scanning');
  expect(screen.getByText('AWS Access Key')).toBeInTheDocument();
});

test('a check that never ran is not shown as having no alerts', async () => {
  const check = { lastSuccessAt: null, unreadRepos: [] };
  show({ totals: zero, repos: [], trend: [], unreadable: [], check });
  expect(await screen.findByRole('alert')).toHaveTextContent('Alert check has not run yet');
  expect(screen.queryByText('No open security alerts')).not.toBeInTheDocument();
});
