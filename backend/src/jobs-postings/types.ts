import type { Http } from '../collect/types.js';

// Job posting sources (#16). Like the article adapters, an adapter reads one official API through `Http`; unlike them
// it needs a key (a user step, #15) and returns postings with a deadline instead of articles.

export type Posting = {
  externalId: string;
  url: string;
  title: string;
  company: string;
  location: string | null;
  experience: string | null;
  experienceMin: number | null;
  experienceMax: number | null;
  /** `YYYY-MM-DD` in Asia/Seoul, or null when the posting has no fixed deadline. */
  deadline: string | null;
  postedAt: Date | null;
  /** Stack or topic tags, lower case. Optional: only sources without structured fields fill them. */
  tags?: string[];
};

export type Filters = {
  keywords: string[];
  region: string | null;
  experienceYears: number | null;
};

export type PostingAdapter = {
  /** Lowercase kebab-case; the row id in `sources` and the queue name suffix. */
  id: string;
  name: string;
  /** Cron in Asia/Seoul. */
  cron: string;
  /** The environment variable that holds the API key, or null when the source needs no key. It is never logged. */
  keyEnv: string | null;
  /** True when the owner's keywords drive the request and the region and experience filters apply (Saramin, Work24). */
  needsKeywords: boolean;
  /**
   * Fetches the postings for every keyword. `complete` is false when a source has more postings than one answer
   * holds, so postings missing from this run are not treated as closed.
   */
  fetch(
    http: Http,
    key: string,
    keywords: string[],
  ): Promise<{ postings: Posting[]; complete: boolean }>;
};
