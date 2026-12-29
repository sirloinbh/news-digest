import { z } from 'zod';

import { clipText } from '../collect/text.js';
import { normalizeSeverity } from '../security-feeds/severity.js';
import type { Severity } from '../security-feeds/types.js';
import { HttpError } from '../standard/http.js';

// Reads the open alerts of one repo through the GitHub API with the read-only token (card #23). Every list is
// optional: a repo with an alert feature turned off counts as no alerts of that kind. A 403 that does not say the
// feature is off means the token may not read that list, which is reported and never counted as no alerts.
// The token goes only in the Authorization header. Secret scanning answers with the secret itself; only its type,
// number and link are read and kept.

export type AlertKind = 'dependabot' | 'code-scanning' | 'secret-scanning' | 'issue';

export type RepoAlert = {
  repo: string;
  kind: AlertKind;
  number: number;
  severity: Severity;
  title: string;
  location: string | null;
  url: string;
  fixUrl: string | null;
  createdAt: Date;
};

export type AlertReader = {
  /**
   * The open alerts of each kind for a repo. A kind whose feature is off is left out of `read`; a kind the token may
   * not read is left out of `read` and listed in `unreadable`. A kind with more pages than are read is left out of
   * `read` and listed in `partial`: its alerts are real, but one that is missing may still be open. A rate limit throws.
   */
  readAlerts(repo: string): Promise<{
    alerts: RepoAlert[];
    read: AlertKind[];
    unreadable: AlertKind[];
    partial: AlertKind[];
  }>;
};

const TIMEOUT_MS = 20_000;
const PAGE = 100;
/** Pages read of one list: 1000 alerts of one kind in one repo. */
const MAX_PAGES = 10;
const API = 'https://api.github.com/';
const text = z.string().max(500);

const dependabot = z
  .array(
    z.object({
      number: z.number(),
      html_url: z.string(),
      created_at: z.string(),
      security_advisory: z.object({ summary: z.string(), severity: z.string().optional() }),
      dependency: z.object({
        package: z.object({ name: z.string() }).optional(),
        manifest_path: z.string().optional(),
      }),
    }),
  )
  .max(PAGE);
const codeScanning = z
  .array(
    z.object({
      number: z.number(),
      html_url: z.string(),
      created_at: z.string(),
      rule: z.object({
        description: text.optional(),
        security_severity_level: z.string().nullable().optional(),
        severity: z.string().nullable().optional(),
      }),
      most_recent_instance: z
        .object({ location: z.object({ path: z.string().optional() }).optional() })
        .optional(),
    }),
  )
  .max(PAGE);
const secretScanning = z
  .array(
    z.object({
      number: z.number(),
      html_url: z.string(),
      created_at: z.string(),
      secret_type_display_name: text.optional(),
    }),
  )
  .max(PAGE);
const issues = z
  .array(
    z.object({
      number: z.number(),
      html_url: z.string(),
      created_at: z.string(),
      title: text,
      pull_request: z.unknown().optional(),
    }),
  )
  .max(PAGE);

/** The wording of GitHub's 403 for a list whose feature is off, as opposed to a missing token permission. */
const FEATURE_OFF = /\b(is|are) disabled\b|not enabled|must be enabled|not available for archived/i;

const message = async (response: Response) => {
  const body = (await response.json().catch(() => null)) as { message?: unknown } | null;
  return typeof body?.message === 'string' ? body.message : '';
};

/**
 * The next page from GitHub's Link header; null on the last page. A link to another host is an error, because the
 * token goes with the request.
 */
function nextPage(response: Response): string | null {
  const next = /<([^>]+)>;\s*rel="next"/.exec(response.headers.get('link') ?? '')?.[1];
  if (!next) return null;
  if (!next.startsWith(API)) throw new Error('GitHub answered a next page on another host');
  return next;
}

export function createAlertReader(options: {
  token: string;
  fetchImpl?: typeof fetch;
}): AlertReader {
  const fetchImpl = options.fetchImpl ?? fetch;
  async function get(
    url: string,
  ): Promise<{ body: unknown; next: string | null } | 'off' | 'unreadable'> {
    const response = await fetchImpl(url, {
      headers: {
        authorization: `Bearer ${options.token}`,
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28',
        'user-agent': 'news-digest/0.1 (personal alert dashboard)',
      },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (response.status === 404) return 'off';
    if (response.status === 403) {
      const reason = await message(response);
      // A rate limit can answer 403 too; as 429 the job retries it.
      if (
        response.headers.get('retry-after') !== null ||
        response.headers.get('x-ratelimit-remaining') === '0' ||
        /rate limit/i.test(reason)
      )
        throw new HttpError(429, 'GitHub rate limit reached');
      return FEATURE_OFF.test(reason) ? 'off' : 'unreadable';
    }
    if (!response.ok) throw new HttpError(response.status, `GitHub answered ${response.status}`);
    return { body: await response.json(), next: nextPage(response) };
  }
  return {
    async readAlerts(repo) {
      const base = `${API}repos/${repo}`;
      const alerts: RepoAlert[] = [];
      const read: AlertKind[] = [];
      const unreadable: AlertKind[] = [];
      const partial: AlertKind[] = [];
      /** The rows of all pages; none when the list could not be read. */
      const list = async <T extends { number: number }>(
        kind: AlertKind,
        path: string,
        schema: z.ZodType<T[]>,
      ): Promise<T[]> => {
        const answer = await get(`${base}/${path}`);
        // Issues cannot be "off" with a 404 (turned off, they answer 410), so there it means no access.
        if (answer === 'unreadable' || (answer === 'off' && kind === 'issue'))
          unreadable.push(kind);
        if (typeof answer === 'string') return [];
        const rows = schema.parse(answer.body);
        let { next } = answer;
        for (let page = 2; next && page <= MAX_PAGES; page++) {
          const more = await get(next);
          // The first page could be read, so this is not a missing permission: keep the rows and call it partial.
          if (typeof more === 'string') break;
          rows.push(...schema.parse(more.body));
          next = more.next;
        }
        (next ? partial : read).push(kind);
        // A new alert moves the last row of a page to the next one while the pages are read, so it can come twice.
        return [...new Map(rows.map((row) => [row.number, row])).values()];
      };
      const make = (
        kind: AlertKind,
        row: { number: number; html_url: string; created_at: string },
        extra: Pick<RepoAlert, 'severity' | 'title' | 'location'>,
      ) =>
        alerts.push({
          repo,
          kind,
          number: row.number,
          url: row.html_url,
          fixUrl: null,
          createdAt: new Date(row.created_at),
          ...extra,
        });

      for (const a of await list(
        'dependabot',
        `dependabot/alerts?state=open&per_page=${PAGE}`,
        dependabot,
      ))
        make('dependabot', a, {
          severity: normalizeSeverity(a.security_advisory.severity),
          title: clipText(
            `${a.dependency.package?.name ?? 'package'}: ${a.security_advisory.summary}`,
            300,
          ),
          location: a.dependency.manifest_path ?? null,
        });
      for (const a of await list(
        'code-scanning',
        `code-scanning/alerts?state=open&per_page=${PAGE}`,
        codeScanning,
      ))
        make('code-scanning', a, {
          severity: normalizeSeverity(
            a.rule.security_severity_level ?? a.rule.severity ?? undefined,
          ),
          title: clipText(a.rule.description ?? 'Code scanning alert', 300),
          location: a.most_recent_instance?.location?.path ?? null,
        });
      // A leaked secret is always treated as critical. Only the type name is kept, never the secret.
      for (const a of await list(
        'secret-scanning',
        `secret-scanning/alerts?state=open&per_page=${PAGE}`,
        secretScanning,
      ))
        make('secret-scanning', a, {
          severity: 'critical',
          title: clipText(a.secret_type_display_name ?? 'Secret', 300),
          location: null,
        });
      const issueList = await list(
        'issue',
        `issues?state=open&labels=${encodeURIComponent('type/security')}&per_page=${PAGE}`,
        issues,
      );
      for (const a of issueList.filter((i) => !i.pull_request))
        make('issue', a, { severity: 'unknown', title: clipText(a.title, 300), location: null });
      return { alerts, read, unreadable, partial };
    },
  };
}
