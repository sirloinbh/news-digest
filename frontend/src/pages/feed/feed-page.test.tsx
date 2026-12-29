import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeAll, expect, test, vi } from 'vitest';

import { toast, Toaster } from '../../components/ui/sonner';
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

const LOADED_AT = '2026-12-30T00:00:00.000Z';
const READ_AT = '2026-12-30T00:00:05.000Z';

/** `items` answers a feed request; when it throws, the server answers 500. */
function renderPage(items: (url: string) => FeedItem[], stateStatus = 200) {
  const calls: { url: string; method: string; body?: string }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method ?? 'GET', body: init?.body as string | undefined });
      const feed = () => {
        try {
          return { items: items(url), loadedAt: LOADED_AT };
        } catch {
          return null;
        }
      };
      const body = url.includes('/api/health')
        ? { status: 'ok' }
        : url.includes('/api/feed-settings')
          ? { stack: ['react'], muted: ['crypto'] }
          : url.includes('/read-all')
            ? { count: 2, readAt: READ_AT }
            : url.includes('/state')
              ? { ok: true }
              : feed();
      if (url.includes('/state') && stateStatus !== 200)
        return Promise.resolve(
          new Response(JSON.stringify({ error: 'No database' }), { status: stateStatus }),
        );
      return Promise.resolve(
        body
          ? new Response(JSON.stringify(body), { status: 200 })
          : new Response(JSON.stringify({ error: 'The page failed' }), { status: 500 }),
      );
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
      <Toaster />
    </QueryClientProvider>,
  );
  return calls;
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

test('shows stories with the summary, source, unread mark and tags, and a story without a summary shows its title', async () => {
  renderPage(() => [
    item({}),
    item({ id: 2, title: 'Plain title', summary: null, tags: [], read: true }),
  ]);
  expect(await screen.findByText('러스트 새 버전이 나왔습니다')).toHaveAttribute('lang', 'ko');
  expect(screen.getByText('rust')).toBeInTheDocument();
  expect(screen.getByText('Plain title')).toBeInTheDocument();
  // Only the unread story has the mark.
  expect(screen.getAllByRole('img', { name: 'Unread' })).toHaveLength(1);
});

test('a story shows its day in Seoul', async () => {
  renderPage(() => [item({ publishedAt: '2026-12-27T15:00:00Z' })]);
  expect(await screen.findByText(/2026-12-28/)).toBeInTheDocument();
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

test('a right-click on a story link changes nothing, and the middle button marks it read', async () => {
  const calls = renderPage(() => [item({})]);
  const link = await screen.findByRole('link', { name: /Rust 2.0 released/ });
  fireEvent(link, new MouseEvent('auxclick', { bubbles: true, button: 2 }));
  fireEvent(link, new MouseEvent('auxclick', { bubbles: true, button: 1 }));
  await waitFor(() => expect(calls.some((c) => c.method === 'PUT')).toBe(true));
  expect(calls.filter((c) => c.method === 'PUT')).toHaveLength(1);
});

test('a row can be marked read and unread again', async () => {
  let read = false;
  const calls = renderPage(() => [item({ read })]);
  fireEvent.click(await screen.findByRole('button', { name: 'Mark as read: Rust 2.0 released' }));
  read = true;
  const unread = await screen.findByRole('button', { name: 'Mark as unread: Rust 2.0 released' });
  expect(screen.queryByRole('img', { name: 'Unread' })).not.toBeInTheDocument();
  await waitFor(() => expect(unread).toBeEnabled());
  fireEvent.click(unread);
  await waitFor(() =>
    expect(calls.filter((c) => c.method === 'PUT').map((c) => c.body)).toEqual([
      JSON.stringify({ read: true }),
      JSON.stringify({ read: false }),
    ]),
  );
});

test('a bookmark that could not be saved says so', async () => {
  renderPage(() => [item({})], 500);
  fireEvent.click(await screen.findByRole('button', { name: 'Bookmark: Rust 2.0 released' }));
  expect(await screen.findByText('Not saved: No database')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Bookmark: Rust 2.0 released' })).toBeEnabled();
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

/** The page a feed request asks for, out of `total` stories, as the API cuts it. */
function pageOf(url: string, total: number, title = (id: number) => `Story ${id}`): FeedItem[] {
  const params = new URL(url, 'http://localhost').searchParams;
  const start = Number(params.get('offset') ?? 0);
  const end = Math.min(total, start + Number(params.get('limit')));
  return Array.from({ length: Math.max(0, end - start) }, (_, i) =>
    item({ id: start + i + 1, title: title(start + i + 1) }),
  );
}
const feedCalls = (calls: { url: string }[]) =>
  calls.filter((c) => c.url.startsWith('/api/feed?')).map((c) => new URL(c.url, 'http://x'));

test('Show more loads the next pages past 100 stories, and a bookmark refreshes all of them', async () => {
  const calls = renderPage((url) => pageOf(url, 140));
  await screen.findByText('Story 30');
  const list = screen.getByRole('list', { name: 'Stories' });
  const more = screen.getByRole('button', { name: 'Show more' });
  for (const last of [60, 90, 120]) {
    fireEvent.click(more);
    await screen.findByText(`Story ${last}`);
    // The same elements stay on the page, so the rows and the keyboard focus are kept.
    expect(screen.getByRole('list', { name: 'Stories' })).toBe(list);
    expect(more).toBeInTheDocument();
    await waitFor(() => expect(more).toHaveTextContent('Show more'));
  }
  expect(screen.getAllByRole('listitem')).toHaveLength(120);
  fireEvent.click(more);
  expect(await screen.findByText('All 140 loaded')).toBeInTheDocument();
  expect(feedCalls(calls).every((url) => url.searchParams.get('limit') === '30')).toBe(true);

  const before = feedCalls(calls).length;
  fireEvent.click(screen.getByRole('button', { name: 'Bookmark: Story 100' }));
  await waitFor(() => expect(feedCalls(calls)).toHaveLength(before + 5));
  expect(screen.getByText('Story 140')).toBeInTheDocument();
});

test('a story that moved to the next page meanwhile is listed once', async () => {
  // The second page starts with the last story of the first one.
  renderPage((url) =>
    url.includes('offset=30')
      ? [item({ id: 30, title: 'Story 30' }), item({ id: 31, title: 'Story 31' })]
      : pageOf(url, 60),
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Show more' }));
  await screen.findByText('Story 31');
  expect(screen.getAllByText('Story 30')).toHaveLength(1);
});

test('a next page that fails keeps the loaded stories and can be tried again', async () => {
  let broken = true;
  renderPage((url) => {
    if (url.includes('offset=30') && broken) throw new Error('500');
    return pageOf(url, 40);
  });
  fireEvent.click(await screen.findByRole('button', { name: 'Show more' }));
  expect(await screen.findByText('The page failed')).toHaveAttribute('role', 'alert');
  expect(screen.getByText('Story 1')).toBeInTheDocument();
  broken = false;
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByText('Story 40')).toBeInTheDocument();
  expect(screen.queryByText('The page failed')).not.toBeInTheDocument();
});

test('typing a word sends one search, and the old stories stay until the new ones are there', async () => {
  const calls = renderPage((url) =>
    url.includes('q=') ? [item({ id: 99, title: 'Found story' })] : [item({ title: 'Old story' })],
  );
  await screen.findByText('Old story');
  const word = 'typescript';
  for (let end = 1; end <= word.length; end++) {
    fireEvent.change(screen.getByLabelText('Search titles and summaries'), {
      target: { value: word.slice(0, end) },
    });
    expect(screen.getByText('Old story')).toBeInTheDocument();
  }
  // Watches every change of the page: the loading placeholder must never replace the list.
  let sawPlaceholder = false;
  const observer = new MutationObserver(() => {
    sawPlaceholder ||= screen.queryByRole('status', { name: 'Loading stories' }) !== null;
  });
  observer.observe(document.body, { childList: true, subtree: true });
  expect(await screen.findByText('Found story')).toBeInTheDocument();
  observer.disconnect();
  expect(sawPlaceholder).toBe(false);
  const searches = feedCalls(calls).flatMap((url) => url.searchParams.get('q') ?? []);
  expect(searches).toEqual([word]);
});

test('Mark all as read clears the unread view of the topic and can be undone', async () => {
  let read = false;
  const calls = renderPage((url) => (url.includes('unread=true') && read ? [] : [item({ read })]));
  await screen.findByText('Rust 2.0 released');
  fireEvent.click(screen.getByRole('radio', { name: 'Security' }));
  fireEvent.click(screen.getByRole('radio', { name: 'Unread' }));
  await waitFor(() => expect(calls.some((c) => c.url.includes('unread=true'))).toBe(true));
  const button = await screen.findByRole('button', { name: 'Mark all as read' });
  button.focus();
  read = true;
  fireEvent.click(button);
  expect(await screen.findByText('Marked 2 stories as read')).toBeInTheDocument();
  expect(screen.getByText('No stories match')).toBeInTheDocument();
  const posts = () => calls.filter((c) => c.method === 'POST');
  expect(posts()).toEqual([
    {
      url: '/api/feed/read-all',
      method: 'POST',
      body: JSON.stringify({ topic: 'security', loadedAt: LOADED_AT }),
    },
  ]);
  // The button stays and keeps the focus, but does nothing on an empty list.
  const after = screen.getByRole('button', { name: 'Mark all as read' });
  expect(after).toHaveFocus();
  expect(after).toHaveAttribute('aria-disabled', 'true');
  fireEvent.click(after);

  read = false;
  fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
  expect(await screen.findByText('Rust 2.0 released')).toBeInTheDocument();
  expect(posts().slice(1)).toEqual([
    {
      url: '/api/feed/read-all/undo',
      method: 'POST',
      body: JSON.stringify({ readAt: READ_AT }),
    },
  ]);
});

test('Mark all as read is not offered for the bookmarks or a search', async () => {
  renderPage(() => [item({})]);
  expect(await screen.findByRole('button', { name: 'Mark all as read' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('radio', { name: 'Bookmarked' }));
  await screen.findByText('Rust 2.0 released');
  expect(screen.queryByRole('button', { name: 'Mark all as read' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('radio', { name: 'All' }));
  await screen.findByRole('button', { name: 'Mark all as read' });
  fireEvent.change(screen.getByLabelText('Search titles and summaries'), {
    target: { value: 'rust' },
  });
  await waitFor(() =>
    expect(screen.queryByRole('button', { name: 'Mark all as read' })).not.toBeInTheDocument(),
  );
});
