import { z } from 'zod';

import { clipText } from '../collect/text.js';
import { normalizeCveId, normalizeSeverity } from '../security-feeds/severity.js';
import type { Severity } from '../security-feeds/types.js';
import { HttpError } from '../standard/http.js';

// The two outside services the dependency matching uses. Both take `fetch` as a parameter, so tests answer with
// fixtures. The GitHub token goes only in the Authorization header and is never logged, stored or put in an error.

const TIMEOUT_MS = 20_000;
const OSV_BATCH = 1000;

export type GithubReader = {
  /** The raw text of the repo's package-lock.json, or null when the repo has none (404). */
  readLockfile(repo: string): Promise<string | null>;
};

export function createGithubReader(options: {
  token: string;
  fetchImpl?: typeof fetch;
}): GithubReader {
  const fetchImpl = options.fetchImpl ?? fetch;
  return {
    async readLockfile(repo) {
      const response = await fetchImpl(
        `https://api.github.com/repos/${repo}/contents/package-lock.json`,
        {
          headers: {
            authorization: `Bearer ${options.token}`,
            accept: 'application/vnd.github.raw+json',
            'x-github-api-version': '2022-11-28',
            'user-agent': 'news-digest/0.1 (personal dependency check)',
          },
          signal: AbortSignal.timeout(TIMEOUT_MS),
        },
      );
      if (response.status === 404) return null;
      if (!response.ok)
        throw new HttpError(response.status, `GitHub answered ${response.status} for ${repo}`);
      return response.text();
    },
  };
}

export type OsvPackage = { name: string; version: string };
export type OsvVuln = {
  id: string;
  summary: string;
  severity: Severity;
  cveId: string | null;
  aliases: string[];
  /** The fixed versions of the affected npm packages, one entry per range that has one. */
  fixes?: PackageFix[];
};

type PackageFix = { name: string; fixed: string };

export type OsvClient = {
  /** The OSV ids that affect each `name@version`. A package with none is missing from the map. */
  queryBatch(packages: OsvPackage[]): Promise<Map<string, string[]>>;
  getVuln(id: string): Promise<OsvVuln>;
};

const batchAnswer = z.object({
  results: z
    .array(
      z.object({
        vulns: z
          .array(z.object({ id: z.string().max(100) }))
          .max(500)
          .optional(),
      }),
    )
    .max(OSV_BATCH),
});
const vulnAnswer = z.object({
  id: z.string(),
  summary: z.string().optional(),
  aliases: z.array(z.string()).max(100).optional(),
  database_specific: z.object({ severity: z.string().optional() }).passthrough().optional(),
  affected: z
    .array(
      z.object({
        package: z.object({ ecosystem: z.string(), name: z.string() }).optional(),
        ranges: z
          .array(
            z.object({
              type: z.string(),
              events: z.array(z.object({ fixed: z.string().max(100).optional() })),
            }),
          )
          .optional(),
      }),
    )
    .optional(),
});

const MAX_FIXES = 500;

// GIT ranges name commits, not versions.
const fixesOf = (affected: z.infer<typeof vulnAnswer>['affected']): PackageFix[] =>
  (affected ?? [])
    .flatMap(({ package: pkg, ranges }) =>
      pkg?.ecosystem === 'npm'
        ? (ranges ?? [])
            .filter((range) => range.type !== 'GIT')
            .flatMap((range) =>
              range.events.flatMap((e) => (e.fixed ? [{ name: pkg.name, fixed: e.fixed }] : [])),
            )
        : [],
    )
    .slice(0, MAX_FIXES);

export function createOsvClient(options: { fetchImpl?: typeof fetch } = {}): OsvClient {
  const fetchImpl = options.fetchImpl ?? fetch;
  const init = (method: string, body?: unknown): RequestInit => ({
    method,
    headers: {
      'content-type': 'application/json',
      'user-agent': 'news-digest/0.1 (personal dependency check)',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  return {
    async queryBatch(packages) {
      const found = new Map<string, string[]>();
      for (let from = 0; from < packages.length; from += OSV_BATCH) {
        const chunk = packages.slice(from, from + OSV_BATCH);
        const response = await fetchImpl(
          'https://api.osv.dev/v1/querybatch',
          init('POST', {
            queries: chunk.map((p) => ({
              package: { name: p.name, ecosystem: 'npm' },
              version: p.version,
            })),
          }),
        );
        if (!response.ok) throw new HttpError(response.status, `OSV answered ${response.status}`);
        const { results } = batchAnswer.parse(await response.json());
        if (results.length !== chunk.length)
          throw new Error('OSV answered a different number of results');
        results.forEach((result, index) => {
          const ids = (result.vulns ?? []).map((v) => v.id);
          if (ids.length > 0) found.set(`${chunk[index].name}@${chunk[index].version}`, ids);
        });
      }
      return found;
    },
    async getVuln(id) {
      const response = await fetchImpl(
        `https://api.osv.dev/v1/vulns/${encodeURIComponent(id)}`,
        init('GET'),
      );
      if (!response.ok)
        throw new HttpError(response.status, `OSV answered ${response.status} for ${id}`);
      const vuln = vulnAnswer.parse(await response.json());
      const aliases = vuln.aliases ?? [];
      return {
        id: vuln.id,
        summary: clipText(vuln.summary ?? '', 300),
        severity: normalizeSeverity(vuln.database_specific?.severity),
        cveId: aliases.map((alias) => normalizeCveId(alias)).find((cve) => cve !== null) ?? null,
        aliases: aliases.slice(0, 20),
        fixes: fixesOf(vuln.affected),
      };
    },
  };
}
