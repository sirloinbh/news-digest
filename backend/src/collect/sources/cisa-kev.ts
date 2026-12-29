import { z } from 'zod';

import { clipText } from '../text.js';
import type { Adapter } from '../types.js';

// CISA Known Exploited Vulnerabilities, CC0 (docs/sources.md). The newest entries by date added.
const URL = 'https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json';
const NEWEST = 50;

const catalog = z.object({
  vulnerabilities: z.array(
    z.object({
      cveID: z.string(),
      vendorProject: z.string().optional(),
      product: z.string().optional(),
      vulnerabilityName: z.string().optional(),
      dateAdded: z.string().optional(),
    }),
  ),
});

export const cisaKev: Adapter = {
  id: 'cisa-kev',
  name: 'CISA Known Exploited Vulnerabilities',
  cron: '5 * * * *',
  async fetch(http, conditional) {
    const response = await http.get(URL, conditional);
    if (response.status === 304) return { notModified: true };
    const { vulnerabilities } = catalog.parse(JSON.parse(response.body));
    const items = vulnerabilities
      .sort((a, b) => (b.dateAdded ?? '').localeCompare(a.dateAdded ?? ''))
      .slice(0, NEWEST)
      .map((v) => {
        const added = v.dateAdded ? new Date(`${v.dateAdded}T00:00:00+09:00`) : null;
        return {
          url: `https://nvd.nist.gov/vuln/detail/${encodeURIComponent(v.cveID)}`,
          title: clipText(
            `${v.cveID}: ${v.vulnerabilityName ?? [v.vendorProject, v.product].filter(Boolean).join(' ')}`,
            300,
          ),
          author: null,
          publishedAt: added && !Number.isNaN(added.getTime()) ? added : null,
          score: null,
          comments: null,
          tags: ['security', 'kev'],
        };
      });
    return { notModified: false, items, etag: response.etag, lastModified: response.lastModified };
  },
};
