import { HttpError } from '../standard/http.js';
import type { Conditional, Http } from './types.js';

const TIMEOUT_MS = 15_000;
const MAX_BYTES = 5 * 1024 * 1024;
const USER_AGENT = 'news-digest/0.1 (personal news reader; +https://news-digest.daysofme.com)';

/**
 * The real network access: a timeout, a size limit, a User-Agent, and ETag / If-Modified-Since. A 304 returns an empty
 * body; any other non-2xx status throws an HttpError, which the job runner treats as retryable for 5xx and 429 and
 * as final for other 4xx (queue.ts).
 */
export function createHttp(fetchImpl: typeof fetch = fetch): Http {
  return {
    async get(url, conditional?: Conditional, extra?: Record<string, string>) {
      const headers: Record<string, string> = { 'user-agent': USER_AGENT, accept: '*/*', ...extra };
      if (conditional?.etag) headers['if-none-match'] = conditional.etag;
      if (conditional?.lastModified) headers['if-modified-since'] = conditional.lastModified;
      const response = await fetchImpl(url, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
      const meta = {
        status: response.status,
        etag: response.headers.get('etag'),
        lastModified: response.headers.get('last-modified'),
      };
      if (response.status === 304) return { ...meta, body: '' };
      if (!response.ok)
        throw new HttpError(response.status, `${new URL(url).host} answered ${response.status}`);
      const declared = Number(response.headers.get('content-length') ?? 0);
      if (declared > MAX_BYTES)
        throw new Error(`${new URL(url).host} sent more than ${MAX_BYTES} bytes`);
      const body = await response.text();
      if (body.length > MAX_BYTES)
        throw new Error(`${new URL(url).host} sent more than ${MAX_BYTES} characters`);
      return { ...meta, body };
    },
  };
}
