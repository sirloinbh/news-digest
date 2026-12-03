import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';

import { type Briefing, BriefingPage } from './briefing-page';

function renderPage(briefing: Briefing | null) {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(new Response(JSON.stringify({ briefing }), { status: 200 }))),
  );
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <BriefingPage />
    </QueryClientProvider>,
  );
}

afterEach(() => vi.unstubAllGlobals());

test('shows the top stories of each topic with the summary and sources', async () => {
  renderPage({
    day: '2026-12-04',
    notified: false,
    topics: {
      dev: [
        {
          id: 1,
          title: 'Rust 2.0 released',
          url: 'https://a.example/1',
          summary: '러스트 새 버전',
          sources: ['Hacker News'],
        },
      ],
      security: [],
      economy: [],
    },
  });
  expect(await screen.findByText('Rust 2.0 released')).toBeInTheDocument();
  expect(screen.getByText('러스트 새 버전')).toBeInTheDocument();
  expect(screen.getByText('2026-12-04')).toBeInTheDocument();
  expect(screen.getAllByText('Nothing in this topic yet.')).toHaveLength(2);
});

test('says so when there is no briefing yet', async () => {
  renderPage(null);
  expect(await screen.findByText('No briefing yet')).toBeInTheDocument();
});
