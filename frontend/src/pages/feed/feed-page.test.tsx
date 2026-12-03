import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, expect, test, vi } from 'vitest';

import { type FeedItem, FeedPage } from './feed-page';

const item = (over: Partial<FeedItem>): FeedItem => ({
  id: 1,
  title: 'Rust 2.0 released',
  url: 'https://a.example/1',
  summary: '러스트 새 버전이 나왔습니다',
  tags: ['rust'],
  sources: ['Hacker News'],
  hotScore: 9,
  publishedAt: '2026-12-01T00:00:00Z',
  read: false,
  bookmarked: false,
  stack: false,
  held: false,
  ...over,
});

function renderPage(items: (url: string) => FeedItem[]) {
  const calls: { url: string; method: string; body?: string }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method ?? 'GET', body: init?.body as string | undefined });
      const body = url.includes('/api/health')
        ? { status: 'ok' }
        : url.includes('/api/feed-settings')
          ? { stack: ['react'], muted: ['crypto'] }
          : url.includes('/state')
            ? { ok: true }
            : { items: items(url) };
      return Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
    }),
  );
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter>
        <Routes>
          <Route path="/" element={<FeedPage />} />
          <Route path="/jobs" element={<h1>Jobs page</h1>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

test('shows stories with the summary, source, unread mark and tags, and a story without a summary shows its title', async () => {
  renderPage(() => [
    item({}),
    item({ id: 2, title: 'Plain title', summary: null, tags: [], read: true }),
  ]);
  expect(await screen.findByText('러스트 새 버전이 나왔습니다')).toBeInTheDocument();
  expect(screen.getByText('rust')).toBeInTheDocument();
  expect(screen.getByText('Plain title')).toBeInTheDocument();
  // Only the unread story has the mark.
  expect(screen.getAllByRole('img', { name: 'Unread' })).toHaveLength(1);
});

test('the topic tabs, the view filter and the search go to the API', async () => {
  const calls = renderPage(() => [item({})]);
  await screen.findByText('Rust 2.0 released');
  fireEvent.click(screen.getByRole('radio', { name: 'Security' }));
  await waitFor(() => expect(calls.some((c) => c.url.includes('topic=security'))).toBe(true));
  fireEvent.click(screen.getByRole('radio', { name: 'Bookmarked' }));
  await waitFor(() => expect(calls.some((c) => c.url.includes('bookmarked=true'))).toBe(true));
  fireEvent.change(screen.getByLabelText('Search titles and summaries'), {
    target: { value: 'rust' },
  });
  await waitFor(() => expect(calls.some((c) => c.url.includes('q=rust'))).toBe(true));
});

test('the Jobs tab leads to the jobs screen', async () => {
  renderPage(() => []);
  fireEvent.click(await screen.findByRole('radio', { name: 'Jobs' }));
  expect(await screen.findByRole('heading', { name: 'Jobs page' })).toBeInTheDocument();
});

test('opening a story marks it read, and the bookmark button toggles the bookmark', async () => {
  const calls = renderPage(() => [item({})]);
  const link = await screen.findByRole('link', { name: /Rust 2.0 released/ });
  link.addEventListener('click', (event) => event.preventDefault());
  fireEvent.click(link);
  await waitFor(() =>
    expect(calls.find((c) => c.method === 'PUT')).toMatchObject({
      url: '/api/feed/1/state',
      body: JSON.stringify({ read: true }),
    }),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Bookmark: Rust 2.0 released' }));
  await waitFor(() =>
    expect(calls.filter((c) => c.method === 'PUT').at(-1)?.body).toBe(
      JSON.stringify({ bookmarked: true }),
    ),
  );
});

test('shows an empty state when nothing matches', async () => {
  renderPage(() => []);
  expect(await screen.findByText('No stories yet')).toBeInTheDocument();
});

test('a story about my stack has the badge', async () => {
  renderPage(() => [item({ stack: true }), item({ id: 2, title: 'Other', stack: false })]);
  await screen.findByText('Other');
  expect(screen.getAllByText('My stack')).toHaveLength(1);
});

test('a story that names a security I hold has the Held badge', async () => {
  renderPage(() => [item({ held: true }), item({ id: 2, title: 'Other', held: false })]);
  await screen.findByText('Other');
  expect(screen.getAllByText('Held')).toHaveLength(1);
});

test('the stack and muted words load, save as lists and refresh the feed', async () => {
  const calls = renderPage(() => [item({})]);
  fireEvent.click(await screen.findByText('Stack and muted words'));
  const stack = await screen.findByLabelText('My stack (separated by commas)');
  await waitFor(() => expect(stack).toHaveValue('react'));
  expect(screen.getByLabelText('Muted words (separated by commas)')).toHaveValue('crypto');
  fireEvent.change(stack, { target: { value: 'react, rust ,' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save words' }));
  await waitFor(() =>
    expect(calls.find((c) => c.method === 'PUT')).toMatchObject({
      url: '/api/feed-settings',
      body: JSON.stringify({ stack: ['react', 'rust'], muted: ['crypto'] }),
    }),
  );
  expect(await screen.findByText('Saved. The feed uses the new words now.')).toBeInTheDocument();
});
