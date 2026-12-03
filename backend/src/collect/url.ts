const TRACKING = /^(utm_[a-z]+|fbclid|gclid|mc_cid|mc_eid|ref|ref_src|igshid|spm)$/i;

/** The link to show: https or http only, no fragment and no tracking parameters. Null for anything else. */
export function cleanUrl(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  url.hash = '';
  for (const key of [...url.searchParams.keys()]) {
    if (TRACKING.test(key)) url.searchParams.delete(key);
  }
  url.searchParams.sort();
  return url.toString();
}

/**
 * The dedupe key: the cleaned link without the scheme, a leading `www.` and a trailing slash, in lower case for the
 * host. The same article reached by http, https or a tracking link has one key.
 */
export function urlKey(raw: string): string | null {
  const cleaned = cleanUrl(raw);
  if (!cleaned) return null;
  const url = new URL(cleaned);
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  const path = url.pathname.replace(/\/+$/, '');
  return `${host}${url.port ? `:${url.port}` : ''}${path}${url.search}`;
}
