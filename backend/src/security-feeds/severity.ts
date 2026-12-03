import type { Severity } from './types.js';

/** A CVE id as it appears in text: `CVE-2026-12345`, any case. */
const CVE = /\bCVE-\d{4}-\d{4,7}\b/gi;

/** Every distinct CVE id in the text, upper case, in order of appearance. */
export function extractCveIds(text: string): string[] {
  return [...new Set((text.match(CVE) ?? []).map((id) => id.toUpperCase()))];
}

/** One CVE id, upper case, or null when the text is not one. */
export function normalizeCveId(text: string | null | undefined): string | null {
  const found = extractCveIds(text ?? '');
  return found.length === 1 && found[0] === (text ?? '').trim().toUpperCase() ? found[0] : null;
}

/** The CVSS v3 bands: 9.0 and up critical, 7.0 high, 4.0 medium, above 0 low. */
export function severityFromScore(score: number | null | undefined): Severity {
  if (score === null || score === undefined || !Number.isFinite(score) || score <= 0)
    return 'unknown';
  if (score >= 9) return 'critical';
  if (score >= 7) return 'high';
  if (score >= 4) return 'medium';
  return 'low';
}

/**
 * One scale for every source. GitHub says "moderate" in some answers and "medium" in others; a name this does not know
 * falls back to the CVSS score, then to unknown.
 */
export function normalizeSeverity(
  name: string | null | undefined,
  score?: number | null,
): Severity {
  switch ((name ?? '').trim().toLowerCase()) {
    case 'critical':
      return 'critical';
    case 'high':
    case 'important':
      return 'high';
    case 'medium':
    case 'moderate':
      return 'medium';
    case 'low':
    case 'minor':
      return 'low';
    default:
      return severityFromScore(score);
  }
}
