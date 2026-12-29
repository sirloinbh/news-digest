import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';

import { apiKey, createQueryClient, useApiQuery } from '../../lib/query';
import { QueryResult } from './query-result';

const PATH = '/api/rows';

function Rows() {
  const rows = useApiQuery<{ rows: string[] }>(apiKey(PATH), PATH);
  return (
    <QueryResult query={rows} label="Loading rows">
      {(data) => data.rows.map((row) => <p key={row}>{row}</p>)}
    </QueryResult>
  );
}

/** Answers with each response in turn, then keeps giving the last one. */
function renderRows(...answers: [status: number, body: unknown][]) {
  let call = 0;
  const fetch = vi.fn(() => {
    const [status, body] = answers[Math.min(call++, answers.length - 1)];
    return Promise.resolve(new Response(JSON.stringify(body), { status }));
  });
  vi.stubGlobal('fetch', fetch);
  const client = createQueryClient();
  render(
    <QueryClientProvider client={client}>
      <Rows />
    </QueryClientProvider>,
  );
  return { client, fetch };
}

afterEach(() => vi.unstubAllGlobals());

test('a failed refresh keeps the rows and says so, and a retry that works removes the notice', async () => {
  const { client } = renderRows(
    [200, { rows: ['First'] }],
    [400, { error: 'Bad day' }],
    [200, { rows: ['First', 'Second'] }],
  );
  expect(screen.getByRole('status', { name: 'Loading rows' })).toBeInTheDocument();
  expect(await screen.findByText('First')).toBeInTheDocument();
  await client.invalidateQueries({ queryKey: apiKey(PATH) });
  expect(await screen.findByText('Could not refresh: Bad day')).toBeInTheDocument();
  expect(screen.getByText('First')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByText('Second')).toBeInTheDocument();
  await waitFor(() => expect(screen.queryByText(/Could not refresh/)).not.toBeInTheDocument());
});

test('a first load that fails with a 4xx shows its message after one request', async () => {
  const { fetch } = renderRows([404, { error: 'No such list' }]);
  expect(await screen.findByText('No such list')).toBeInTheDocument();
  expect(fetch).toHaveBeenCalledTimes(1);
});
