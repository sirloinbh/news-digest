import { z } from 'zod';

import { clipText } from '../collect/text.js';
import { cleanUrl } from '../collect/url.js';
import { normalizeCveId, normalizeSeverity } from './severity.js';
import type { Advisory, AdvisoryAdapter } from './types.js';

// GitHub Advisory Database, reviewed npm advisories (docs/sources.md: Use with conditions, CC BY 4.0): credit the
// source and link each advisory. No token: the unauthenticated limit is far above one request every three hours, and
// the stored ETag keeps most requests free.
const URL =
  'https://api.github.com/advisories?ecosystem=npm&type=reviewed&per_page=100&sort=published';

const answer = z
  .array(
    z.object({
      ghsa_id: z.string().max(40),
      cve_id: z.string().nullable().optional(),
      html_url: z.string(),
      summary: z.string(),
      severity: z.string().nullable().optional(),
      published_at: z.string().nullable().optional(),
      cvss: z.object({ score: z.number().nullable().optional() }).nullable().optional(),
      vulnerabilities: z
        .array(
          z.object({
            package: z.object({ ecosystem: z.string(), name: z.string() }).nullable().optional(),
            vulnerable_version_range: z.string().nullable().optional(),
            first_patched_version: z.string().nullable().optional(),
          }),
        )
        .max(200)
        .nullable()
        .optional(),
    }),
  )
  .max(200);

export const githubAdvisories: AdvisoryAdapter = {
  id: 'github-advisories',
  name: 'GitHub Advisory Database',
  cron: '15 */3 * * *',
  async fetch(http, conditional) {
    const response = await http.get(URL, conditional);
    if (response.status === 304) return { notModified: true };
    const advisories: Advisory[] = [];
    for (const item of answer.parse(JSON.parse(response.body))) {
      const url = cleanUrl(item.html_url);
      if (!url) continue;
      const score = item.cvss?.score ?? null;
      advisories.push({
        advisoryId: item.ghsa_id,
        cveId: normalizeCveId(item.cve_id),
        title: clipText(item.summary, 300),
        severity: normalizeSeverity(item.severity, score),
        cvss: score,
        url,
        publishedAt: item.published_at ? new Date(item.published_at) : null,
        packages: (item.vulnerabilities ?? []).flatMap((v) =>
          v.package
            ? [
                {
                  ecosystem: v.package.ecosystem.toLowerCase(),
                  name: v.package.name,
                  range: v.vulnerable_version_range ?? null,
                  fixed: v.first_patched_version ?? null,
                },
              ]
            : [],
        ),
      });
    }
    return {
      notModified: false,
      advisories,
      etag: response.etag,
      lastModified: response.lastModified,
    };
  },
};
