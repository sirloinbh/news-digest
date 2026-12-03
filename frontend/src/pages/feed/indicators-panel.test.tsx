import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';

import { type IndicatorCard, IndicatorsPanel } from './indicators-panel';

function show(indicators: IndicatorCard[]) {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(new Response(JSON.stringify({ indicators }), { status: 200 }))),
  );
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <IndicatorsPanel />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

test('shows each indicator with its value, period and change, and a placeholder before the first run', async () => {
  show([
    {
      code: 'base-rate',
      label: 'Base rate',
      unit: '%',
      value: 2.5,
      period: '20261203',
      previous: 2.75,
      change: -0.25,
    },
    {
      code: 'krw-usd',
      label: 'KRW per USD',
      unit: 'KRW',
      value: 1385.2,
      period: '20261203',
      previous: 1385.2,
      change: 0,
    },
    {
      code: 'cpi',
      label: 'Consumer prices',
      unit: 'index',
      value: null,
      period: null,
      previous: null,
      change: null,
    },
  ]);
  expect(await screen.findByText('Base rate')).toBeInTheDocument();
  expect(screen.getByText('2.5')).toBeInTheDocument();
  expect(screen.getByText('2026-12-03 · -0.25 since the one before')).toBeInTheDocument();
  expect(screen.getByText('1,385.2')).toBeInTheDocument();
  expect(screen.getByText('2026-12-03 · unchanged')).toBeInTheDocument();
  expect(screen.getByText('Not collected yet')).toBeInTheDocument();
});
