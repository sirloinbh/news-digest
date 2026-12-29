import { z } from 'zod';

import { clipText } from '../collect/text.js';
import { normalizeCveId } from './severity.js';
import type { AdvisoryAdapter } from './types.js';

// The CISA Known Exploited Vulnerabilities list, CC0 (docs/sources.md), as advisories. The list has no severity, so
// the severity is unknown here; what matters is that the CVE is exploited in the wild, and a GitHub advisory with the
// same CVE id shows it. Only the newest entries become advisories; every CVE id of the list is kept in
// `known_exploited_cves`, which the exploited checks read (#135). Its entries also still appear as articles (collect/).
const URL = 'https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json';
const NEWEST = 100;

const catalog = z.object({
  vulnerabilities: z
    .array(
      z.object({
        cveID: z.string(),
        vendorProject: z.string().optional(),
        product: z.string().optional(),
        vulnerabilityName: z.string().optional(),
        dateAdded: z.string().optional(),
      }),
    )
    .max(10_000),
});

export const cisaKevAdvisories: AdvisoryAdapter = {
  id: 'cisa-kev-advisories',
  name: 'CISA Known Exploited Vulnerabilities',
  cron: '35 * * * *',
  listsExploitedCves: true,
  async fetch(http, conditional) {
    const response = await http.get(URL, conditional);
    if (response.status === 304) return { notModified: true };
    const { vulnerabilities } = catalog.parse(JSON.parse(response.body));
    const exploitedCves = vulnerabilities.flatMap((v) => normalizeCveId(v.cveID) ?? []);
    const advisories = vulnerabilities
      .sort((a, b) => (b.dateAdded ?? '').localeCompare(a.dateAdded ?? ''))
      .slice(0, NEWEST)
      .flatMap((v) => {
        const cveId = normalizeCveId(v.cveID);
        if (!cveId) return [];
        const added = v.dateAdded ? new Date(`${v.dateAdded}T00:00:00+09:00`) : null;
        const what = v.vulnerabilityName ?? [v.vendorProject, v.product].filter(Boolean).join(' ');
        return [
          {
            advisoryId: cveId,
            cveId,
            title: clipText(`${cveId}: ${what}`, 300),
            severity: 'unknown' as const,
            cvss: null,
            url: `https://nvd.nist.gov/vuln/detail/${encodeURIComponent(cveId)}`,
            publishedAt: added && !Number.isNaN(added.getTime()) ? added : null,
            packages: [],
          },
        ];
      });
    return {
      notModified: false,
      advisories,
      exploitedCves,
      etag: response.etag,
      lastModified: response.lastModified,
    };
  },
};
