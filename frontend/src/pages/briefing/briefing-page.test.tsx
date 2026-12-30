import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, expect, test, vi } from 'vitest';

import { toast, Toaster } from '../../components/ui/sonner';
import { type Briefing, BriefingPage } from './briefing-page';

function renderPage(briefing: Briefing | null, stateStatus = 200) {
  const fetch = vi.fn((url: string, _init?: RequestInit) =>
    Promise.resolve(
      url.includes('/state')
        ? new Response(JSON.stringify({ error: 'Story not found' }), { status: stateStatus })
        : new Response(JSON.stringify({ briefing }), { status: 200 }),
    ),
  );
  vi.stubGlobal('fetch', fetch);
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <BriefingPage />
      <Toaster />
    </QueryClientProvider>,
  );
  return fetch;
}

beforeAll(() => {
  // The toaster reads the color scheme, which jsdom does not have.
  window.matchMedia ??= (query: string) =>
    ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }) as unknown as MediaQueryList;
});
afterEach(() => {
  vi.unstubAllGlobals();
  toast.dismiss(); // the toasts outlive the Toaster of one test
});

test('shows the top stories of each topic with the summary and sources', async () => {
  renderPage({
    day: '2026-12-04',
    notified: false,
    brief: null,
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
  expect(screen.getByText('러스트 새 버전')).toHaveAttribute('lang', 'ko');
  expect(screen.getByText('2026-12-04')).toBeInTheDocument();
  expect(screen.getAllByText('Nothing in this topic yet.')).toHaveLength(2);
});

test('shows the written brief of the day with its source links', async () => {
  renderPage({
    ...withStory,
    brief: {
      text: '## 오늘의 핵심\n\n- Go 2 ([Lobsters](https://a.example/7))',
      createdAt: '2026-12-04T22:15:00.000Z',
    },
  });
  const brief = await screen.findByRole('region', { name: 'Morning brief' });
  expect(within(brief).getByRole('heading', { name: '오늘의 핵심' })).toBeInTheDocument();
  expect(within(brief).getByRole('link', { name: /Lobsters/ })).toHaveAttribute(
    'href',
    'https://a.example/7',
  );
  expect(within(brief).getByText(/Written by AI/)).toBeInTheDocument();
});

test('says so when there is no briefing yet', async () => {
  renderPage(null);
  expect(await screen.findByText('No briefing yet')).toBeInTheDocument();
});

const withStory: Briefing = {
  day: '2026-12-04',
  notified: false,
  brief: null,
  topics: {
    dev: [
      {
        id: 7,
        title: 'Go 2 is out',
        url: 'https://a.example/7',
        summary: null,
        sources: ['Lobsters'],
      },
    ],
    security: [],
    economy: [],
  },
};

async function openStory(stateStatus: number) {
  const fetch = renderPage(withStory, stateStatus);
  const link = await screen.findByRole('link', { name: /Go 2 is out/ });
  link.addEventListener('click', (event) => event.preventDefault());
  fireEvent.click(link);
  await waitFor(() =>
    expect(fetch.mock.calls.find(([, init]) => init?.method === 'PUT')).toMatchObject([
      '/api/feed/7/state',
      { body: JSON.stringify({ read: true }) },
    ]),
  );
}

test('opening a story marks it read, and says so when that failed', async () => {
  await openStory(500);
  expect(await screen.findByText('Not saved: Story not found')).toBeInTheDocument();
});

test('a story that is no longer in the feed opens without an error', async () => {
  await openStory(404);
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(screen.queryByText(/Not saved/)).not.toBeInTheDocument();
});
