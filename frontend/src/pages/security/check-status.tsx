import { AlertBanner } from '../../components/ui/alert-banner';

export type CheckState = { lastSuccessAt: string | null; unreadRepos: string[] };

/** The checks run once a day, so a success older than this means at least one run did not finish. */
const STALE_AFTER_MS = 26 * 60 * 60 * 1000;
const time = new Intl.DateTimeFormat('sv-SE', {
  dateStyle: 'short',
  timeStyle: 'short',
  timeZone: 'Asia/Seoul',
});

// When a security check last ran, with a warning when it never ran, is old or could not read a repo, so an empty list
// is not taken as all clear.
export function CheckStatus({ label, check }: { label: string; check: CheckState }) {
  if (!check.lastSuccessAt)
    return <AlertBanner>{label} has not run yet, so its results are unknown.</AlertBanner>;
  const at = new Date(check.lastSuccessAt);
  const checked = `${label}: last checked ${time.format(at)}.`;
  const stale = Date.now() - at.getTime() > STALE_AFTER_MS;
  const unread = check.unreadRepos.map((repo) => repo.slice(repo.indexOf('/') + 1)).join(', ');
  if (!stale && !unread) return <p className="text-caption text-muted-foreground">{checked}</p>;
  return (
    <AlertBanner>
      {checked}
      {stale && ' This is more than a day old, so newer problems are not shown.'}
      {unread && ` Could not read: ${unread}.`}
    </AlertBanner>
  );
}
