import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';

import { DeepReadPage, type DeepReadWeek } from './deep-read-page';

const week = (day: string, title: string, near: Partial<DeepReadWeek> = {}): DeepReadWeek => ({
  week: day,
  older: null,
  newer: null,
  articles: [
    {
      title,
      url: 'https://dev.to/a/b',
      author: 'Ann',
      minutes: 9,
      notes: '## 핵심 내용\n\n본문',
    },
  ],
  ...near,
});

function renderPage(answer: (url: string) => DeepReadWeek | null) {
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string) =>
      Promise.resolve(new Response(JSON.stringify({ deepRead: answer(url) }), { status: 200 })),
    ),
  );
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <DeepReadPage />
    </QueryClientProvider>,
  );
}

afterEach(() => vi.unstubAllGlobals());

test('shows the notes of the latest week and moves to an older one', async () => {
  renderPage((url) =>
    url.includes('week=2026-12-21')
      ? week('2026-12-21', 'Old article', { newer: '2026-12-28' })
      : week('2026-12-28', 'New article', { older: '2026-12-21' }),
  );
  expect(await screen.findByRole('link', { name: /New article/ })).toHaveAttribute(
    'href',
    'https://dev.to/a/b',
  );
  expect(screen.getByText('Ann · DEV Community · 9 min read')).toBeInTheDocument();
  expect(screen.getByText('핵심 내용')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Newer' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Older' }));
  expect(await screen.findByRole('link', { name: /Old article/ })).toBeInTheDocument();
  expect(screen.getByText('Week of 2026-12-21')).toBeInTheDocument();
});

test('says so when there are no notes yet', async () => {
  renderPage(() => null);
  expect(await screen.findByText('No notes yet')).toBeInTheDocument();
});
