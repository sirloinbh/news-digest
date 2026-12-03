import { z } from 'zod';

import { normalizeSeverity } from '../security-feeds/severity.js';
import type { Severity } from '../security-feeds/types.js';
import { HttpError } from '../standard/http.js';

// Reads the open alerts of one repo through the GitHub API with the read-only token (card #23). Every list is
// optional: a repo with an alert feature turned off answers 404 or 403 and counts as no alerts of that kind.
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
  /** The open alerts of each kind for a repo; a kind the repo cannot answer is left out of `read`. */
  readAlerts(repo: string): Promise<{ alerts: RepoAlert[]; read: AlertKind[] }>;
};

const TIMEOUT_MS = 20_000;
const PAGE = 100;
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

const clip = (value: string, length: number) => value.replace(/\s+/g, ' ').trim().slice(0, length);

export function createAlertReader(options: {
  token: string;
  fetchImpl?: typeof fetch;
}): AlertReader {
  const fetchImpl = options.fetchImpl ?? fetch;
  async function get(url: string): Promise<unknown | null> {
    const response = await fetchImpl(url, {
      headers: {
        authorization: `Bearer ${options.token}`,
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28',
        'user-agent': 'news-digest/0.1 (personal alert dashboard)',
      },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (response.status === 404 || response.status === 403) return null;
    if (!response.ok) throw new HttpError(response.status, `GitHub answered ${response.status}`);
    return response.json();
  }
  return {
    async readAlerts(repo) {
      const base = `https://api.github.com/repos/${repo}`;
      const alerts: RepoAlert[] = [];
      const read: AlertKind[] = [];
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

      const dep = await get(`${base}/dependabot/alerts?state=open&per_page=${PAGE}`);
      if (dep !== null) {
        read.push('dependabot');
        for (const a of dependabot.parse(dep))
          make('dependabot', a, {
            severity: normalizeSeverity(a.security_advisory.severity),
            title: clip(
              `${a.dependency.package?.name ?? 'package'}: ${a.security_advisory.summary}`,
              300,
            ),
            location: a.dependency.manifest_path ?? null,
          });
      }
      const code = await get(`${base}/code-scanning/alerts?state=open&per_page=${PAGE}`);
      if (code !== null) {
        read.push('code-scanning');
        for (const a of codeScanning.parse(code))
          make('code-scanning', a, {
            severity: normalizeSeverity(
              a.rule.security_severity_level ?? a.rule.severity ?? undefined,
            ),
            title: clip(a.rule.description ?? 'Code scanning alert', 300),
            location: a.most_recent_instance?.location?.path ?? null,
          });
      }
      const secret = await get(`${base}/secret-scanning/alerts?state=open&per_page=${PAGE}`);
      if (secret !== null) {
        read.push('secret-scanning');
        // A leaked secret is always treated as critical. Only the type name is kept, never the secret.
        for (const a of secretScanning.parse(secret))
          make('secret-scanning', a, {
            severity: 'critical',
            title: clip(a.secret_type_display_name ?? 'Secret', 300),
            location: null,
          });
      }
      const issueList = await get(
        `${base}/issues?state=open&labels=${encodeURIComponent('type/security')}&per_page=${PAGE}`,
      );
      if (issueList !== null) {
        read.push('issue');
        for (const a of issues.parse(issueList).filter((i) => !i.pull_request))
          make('issue', a, { severity: 'unknown', title: clip(a.title, 300), location: null });
      }
      return { alerts, read };
    },
  };
}
