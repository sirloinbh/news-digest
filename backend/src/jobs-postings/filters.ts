import type { Filters, Posting } from './types.js';

/**
 * The owner's region and experience filters, applied to what a source returned. A posting that does not state its
 * region or experience is kept: hiding it would hide a posting the owner might want.
 */
export function matchesFilters(posting: Posting, filters: Filters): boolean {
  if (filters.region && posting.location && !posting.location.includes(filters.region))
    return false;
  const years = filters.experienceYears;
  if (years !== null) {
    if (posting.experienceMin !== null && years < posting.experienceMin) return false;
    if (posting.experienceMax !== null && years > posting.experienceMax) return false;
  }
  return true;
}

/** A calendar day in Asia/Seoul from a Unix time in seconds. */
export function seoulDate(unixSeconds: number): string {
  return new Date((unixSeconds + 9 * 3600) * 1000).toISOString().slice(0, 10);
}
