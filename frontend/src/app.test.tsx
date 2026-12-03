import { render, screen } from '@testing-library/react';
import { expect, test, vi } from 'vitest';

import { App } from './app';

test('shows the server status from /api/health', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() =>
      Promise.resolve(
        new Response(JSON.stringify({ status: 'ok', items: [], stack: [], muted: [] }), {
          status: 200,
        }),
      ),
    ),
  );
  render(<App />);
  expect(screen.getByRole('heading', { name: 'Feed' })).toBeInTheDocument();
  expect(await screen.findByText('Server connected')).toBeInTheDocument();
});
