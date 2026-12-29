import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';

import { toast } from '../../components/ui/sonner';
import { type PushTestResult, urlBase64ToUint8Array } from '../../lib/web-push';
import { PushControl } from './push-control';

// The push browser APIs are faked: a registration with one pushManager, and the server answers by path.
function setup(options: {
  enabled: boolean;
  supported?: boolean;
  subscribed?: boolean;
  permission?: string;
  /** What the server answers to a test notification. */
  reached?: PushTestResult;
}) {
  const sub = {
    endpoint: 'https://push.example/1',
    toJSON: () => ({ endpoint: 'https://push.example/1', keys: { p256dh: 'p', auth: 'a' } }),
    unsubscribe: vi.fn(() => Promise.resolve(true)),
  };
  let current: typeof sub | null = options.subscribed ? sub : null;
  const registration = {
    pushManager: {
      getSubscription: vi.fn(() => Promise.resolve(current)),
      subscribe: vi.fn(() => {
        current = sub;
        return Promise.resolve(sub);
      }),
    },
  };
  if (options.supported !== false) {
    vi.stubGlobal('PushManager', class {});
    vi.stubGlobal('Notification', {
      requestPermission: () => Promise.resolve(options.permission ?? 'granted'),
    });
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { ready: Promise.resolve(registration) },
    });
  } else {
    // jsdom has no PushManager: leave it undefined.
    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: undefined });
  }
  const calls: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init?: RequestInit) => {
      calls.push(`${init?.method ?? 'GET'} ${url}`);
      const body =
        url === '/api/push/config'
          ? { enabled: options.enabled, publicKey: options.enabled ? 'BEl0' : null }
          : url === '/api/push/test'
            ? (options.reached ?? { sent: 1, removed: 0, failed: 0 })
            : { ok: true };
      return Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
    }),
  );
  return { calls, sub };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test('it shows nothing while the server has no VAPID keys', async () => {
  const { calls } = setup({ enabled: false });
  const { container } = render(<PushControl />);
  await waitFor(() => expect(calls).toContain('GET /api/push/config'));
  expect(container).toBeEmptyDOMElement();
});

test('it is a named block that says whether this device is on', async () => {
  setup({ enabled: true, subscribed: true });
  render(<PushControl />);
  const block = await screen.findByRole('region', { name: 'Push notifications' });
  expect(block).toHaveTextContent('On for this device.');
});

test('it shows nothing in a browser without push', () => {
  setup({ enabled: true, supported: false });
  const { container } = render(<PushControl />);
  expect(container).toBeEmptyDOMElement();
});

test('turning it on subscribes this device and saves it', async () => {
  const { calls } = setup({ enabled: true });
  render(<PushControl />);
  fireEvent.click(await screen.findByRole('button', { name: 'Turn notifications on' }));
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Turn notifications off' })).toBeTruthy(),
  );
  expect(calls).toContain('PUT /api/push/subscription');
});

test('turning it off removes the device', async () => {
  const { calls, sub } = setup({ enabled: true, subscribed: true });
  render(<PushControl />);
  fireEvent.click(await screen.findByRole('button', { name: 'Turn notifications off' }));
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Turn notifications on' })).toBeTruthy(),
  );
  expect(calls).toContain('DELETE /api/push/subscription');
  expect(sub.unsubscribe).toHaveBeenCalled();
});

test('a refused permission leaves it off', async () => {
  const { calls } = setup({ enabled: true, permission: 'denied' });
  render(<PushControl />);
  fireEvent.click(await screen.findByRole('button', { name: 'Turn notifications on' }));
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Turn notifications on' })).toBeTruthy(),
  );
  expect(calls).not.toContain('PUT /api/push/subscription');
});

test.each([
  [{ sent: 1, removed: 0, failed: 0 }, 'success', 'A test notification was sent'],
  [
    { sent: 0, removed: 1, failed: 0 },
    'error',
    'The test notification could not be delivered. Turn notifications off and on again.',
  ],
  [
    { sent: 1, removed: 1, failed: 1 },
    'error',
    'Sent to 1 device, but 2 devices could not be reached. If this one got nothing, turn notifications off and on again.',
  ],
] as const)('a test notification that reached %o shows its result', async (reached, kind, text) => {
  const success = vi.spyOn(toast, 'success');
  const error = vi.spyOn(toast, 'error');
  const { calls } = setup({ enabled: true, subscribed: true, reached });
  render(<PushControl />);
  fireEvent.click(await screen.findByRole('button', { name: 'Send a test notification' }));
  const [shown, other] = kind === 'success' ? [success, error] : [error, success];
  await waitFor(() => expect(shown).toHaveBeenCalledWith(text));
  expect(other).not.toHaveBeenCalled();
  expect(calls).toContain('POST /api/push/test');
});

test('the VAPID public key is turned into the bytes the browser subscribes with', () => {
  // "AQID" is base64url for the bytes 1, 2, 3; "-_8" pads to "+/8=", the bytes 251, 255.
  expect(Array.from(urlBase64ToUint8Array('AQID'))).toEqual([1, 2, 3]);
  expect(Array.from(urlBase64ToUint8Array('-_8'))).toEqual([251, 255]);
});
