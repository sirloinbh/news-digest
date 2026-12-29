import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, expect, test, vi } from 'vitest';

import { Toaster } from '../../components/ui/sonner';
import { createQueryClient } from '../../lib/query';
import { type JobPosting, JobsPage } from './jobs-page';

const filters = { keywords: ['node'], region: '서울', experienceYears: 3 };
const posting = (over: Partial<JobPosting>): JobPosting => ({
  id: 1,
  source: 'Saramin',
  url: 'https://jobs.example/1',
  title: 'Backend developer',
  company: 'Acme',
  location: '서울',
  experience: '경력',
  deadline: '2026-12-31',
  firstSeenAt: '2026-12-03T00:00:00Z',
  closedAt: null,
  isNew: true,
  tags: [],
  matchScore: null,
  matchSkills: [],
  savedApplicationId: null,
  ...over,
});

function renderPage(
  handler: (url: string, init?: RequestInit) => unknown,
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
) {
  const calls: { url: string; init?: RequestInit }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init?: RequestInit) => {
      calls.push({ url, init });
      const answer = handler(url, init);
      return Promise.resolve(
        answer instanceof Response ? answer : new Response(JSON.stringify(answer), { status: 200 }),
      );
    }),
  );
  render(
    <QueryClientProvider client={client}>
      <JobsPage />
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
  vi.restoreAllMocks();
});

test('shows the filters and marks new and closed postings', async () => {
  renderPage((url) => {
    if (url.includes('job-filters')) return filters;
    return {
      postings: url.includes('closed')
        ? [posting({ id: 2, title: 'Old role', closedAt: '2026-12-02T00:00:00Z', isNew: false })]
        : [posting({})],
    };
  });
  expect(await screen.findByDisplayValue('node')).toBeInTheDocument();
  expect(await screen.findByText('Backend developer')).toBeInTheDocument();
  expect(screen.getByText('New')).toBeInTheDocument();
  expect(screen.getByText(/Deadline 2026-12-31/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('radio', { name: 'Closed' }));
  expect(await screen.findByText('Old role')).toBeInTheDocument();
  expect(screen.getByText('Closed', { selector: '[data-slot="badge"]' })).toBeInTheDocument();
});

test('shows the match score, and asks for the best match first when chosen', async () => {
  const calls = renderPage((url) => {
    if (url.includes('job-filters')) return filters;
    return {
      postings: [
        posting({ id: 1, matchScore: 85, matchSkills: ['typescript'] }),
        posting({ id: 2, title: 'Other role', matchScore: 20 }),
        posting({ id: 3, title: 'Unscored role', matchScore: null }),
      ],
    };
  });
  expect(await screen.findByText('Match 85')).toBeInTheDocument();
  expect(screen.getByText('Match 20')).toBeInTheDocument();
  expect(screen.queryByText(/Match null/)).not.toBeInTheDocument();
  expect(screen.getByText('Matches your skills: typescript')).toBeInTheDocument();
  expect(screen.getAllByText(/Matches your skills/)).toHaveLength(1);
  fireEvent.click(screen.getByRole('radio', { name: 'Best match' }));
  await waitFor(() => expect(calls.some((c) => c.url.includes('sort=match'))).toBe(true));
});

test('saves the edited filters', async () => {
  const calls = renderPage((url, init) =>
    url.includes('job-filters')
      ? init?.method === 'PUT'
        ? JSON.parse(String(init.body))
        : filters
      : { postings: [] },
  );
  const keywords = await screen.findByLabelText(/Keywords/);
  fireEvent.change(keywords, { target: { value: 'react, node' } });
  fireEvent.change(screen.getByLabelText('Region contains'), { target: { value: '' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save filters' }));
  await waitFor(() => expect(calls.some((c) => c.init?.method === 'PUT')).toBe(true));
  const put = calls.find((c) => c.init?.method === 'PUT');
  expect(JSON.parse(String(put?.init?.body))).toEqual({
    keywords: ['react', 'node'],
    region: null,
    experienceYears: 3,
  });
  expect(await screen.findByText(/Filters saved/)).toBeInTheDocument();
});

test('refuses years that are not a whole number', async () => {
  const calls = renderPage((url) => (url.includes('job-filters') ? filters : { postings: [] }));
  const years = await screen.findByLabelText('My years of experience');
  fireEvent.change(years, { target: { value: 'abc' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save filters' }));
  expect(await screen.findByText(/whole number/)).toBeInTheDocument();
  expect(calls.some((c) => c.init?.method === 'PUT')).toBe(false);
});

test('Save asks first, posts the save request once confirmed, and a saved posting shows a Saved badge', async () => {
  let saved = false;
  const calls = renderPage((url, init) => {
    if (url.includes('job-filters')) return filters;
    if (init?.method === 'POST') {
      saved = true;
      return { applicationId: 9, duplicate: false };
    }
    return {
      postings: [
        posting({ savedApplicationId: saved ? 9 : null }),
        posting({ id: 2, title: 'Done role', savedApplicationId: 4 }),
      ],
    };
  });
  expect(await screen.findByText('Backend developer')).toBeInTheDocument();
  expect(screen.getByText('Saved')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Save to applications' }));
  expect(await screen.findByText('Save to your applications?')).toBeInTheDocument();
  expect(calls.some((c) => c.init?.method === 'POST')).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() =>
    expect(
      calls.some((c) => c.url.endsWith('/api/job-postings/1/save') && c.init?.method === 'POST'),
    ).toBe(true),
  );
  expect(await screen.findByText('Saved as a draft in your applications.')).toBeInTheDocument();
  // The Save button of the row is gone, so focus goes to the row itself.
  await waitFor(() => expect(screen.getAllByText('Saved')).toHaveLength(2));
  await waitFor(() => expect(screen.getByText('Backend developer').closest('li')).toHaveFocus());
});

test('a failed save shows its reason in the open dialog, and the next try starts clean', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined); // the dialog logs the rejection
  const reason = 'Saving needs the shared-ai service token, which is not set yet';
  renderPage((url, init) => {
    if (url.includes('job-filters')) return filters;
    if (init?.method === 'POST')
      return new Response(JSON.stringify({ error: reason }), { status: 503 });
    return { postings: [posting({})] };
  });
  fireEvent.click(await screen.findByRole('button', { name: 'Save to applications' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Save' }));
  const dialog = await screen.findByRole('dialog');
  await waitFor(() =>
    expect(within(dialog).getByRole('alert')).toHaveTextContent(`Not saved: ${reason}`),
  );
  fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  await waitFor(() => expect(screen.getByText('Backend developer').closest('li')).toHaveFocus());
  fireEvent.click(screen.getByRole('button', { name: 'Save to applications' }));
  expect(within(await screen.findByRole('dialog')).getByRole('alert')).toBeEmptyDOMElement();
});

test('a save also refreshes the list in the other order, which was loaded before it', async () => {
  let saved = false;
  renderPage((url, init) => {
    if (url.includes('job-filters')) return filters;
    if (init?.method === 'POST') {
      saved = true;
      return { applicationId: 9, duplicate: false };
    }
    return { postings: [posting({ savedApplicationId: saved ? 9 : null })] };
  }, createQueryClient());
  await screen.findByText('Backend developer');
  fireEvent.click(screen.getByRole('radio', { name: 'Best match' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Save to applications' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Save' }));
  expect(await screen.findByText('Saved')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('radio', { name: 'Newest' }));
  expect(await screen.findByText('Saved')).toBeInTheDocument();
});
