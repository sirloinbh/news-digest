import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';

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

function show(critical: CriticalItem[]) {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(new Response(JSON.stringify({ critical }), { status: 200 }))),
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
