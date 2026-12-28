import type { Conditional, Http } from '../collect/types.js';

// Security advisories (#21). Like the article adapters they read one official feed through `Http`; unlike them they
// return advisories with a severity and the affected packages, which the dependency matching (#22) reads.

export const SEVERITIES = ['critical', 'high', 'medium', 'low', 'unknown'] as const;
export type Severity = (typeof SEVERITIES)[number];

/** One affected package: the ecosystem (npm), its name, the vulnerable range and the first fixed version. */
export type AffectedPackage = {
  ecosystem: string;
  name: string;
  range: string | null;
  fixed: string | null;
};

export type Advisory = {
  /** The id the source uses: a GHSA id, or the CVE id for the CISA list. */
  advisoryId: string;
  cveId: string | null;
  title: string;
  severity: Severity;
  cvss: number | null;
  url: string;
  publishedAt: Date | null;
  packages: AffectedPackage[];
};

type FetchResult =
  | { notModified: true }
  | {
      notModified: false;
      advisories: Advisory[];
      /** Every CVE id of a known-exploited list, not only those of `advisories`. */
      exploitedCves?: string[];
      etag: string | null;
      lastModified: string | null;
    };

export type AdvisoryAdapter = {
  /** Lowercase kebab-case; the row id in `sources` and the queue name suffix. */
  id: string;
  name: string;
  /** Cron in Asia/Seoul. */
  cron: string;
  /** The source gives `exploitedCves`. */
  listsExploitedCves?: boolean;
  fetch(http: Http, conditional: Conditional): Promise<FetchResult>;
};
