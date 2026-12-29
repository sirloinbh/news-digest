import type { Posting } from './types.js';

/** Adds a posting to the answers of one run, and remembers every keyword that found it. */
export function addFound(postings: Map<string, Posting>, posting: Posting, keyword: string): void {
  const before = postings.get(posting.externalId)?.foundBy ?? [];
  postings.set(posting.externalId, { ...posting, foundBy: [...before, keyword] });
}
