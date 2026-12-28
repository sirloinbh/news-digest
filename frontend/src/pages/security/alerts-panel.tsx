import { LineChart } from '../../components/chart/chart';
import { ExternalLink } from '../../components/external-link/external-link';
import { List, ListItem } from '../../components/list/list';
import { LoadFailed, LoadingRegion } from '../../components/load-state/load-state';
import { AlertBanner } from '../../components/ui/alert-banner';
import { Badge } from '../../components/ui/badge';
import { EmptyState } from '../../components/ui/empty-state';
import { StatCard } from '../../components/ui/stat-card';
import { LockedIcon } from '../../lib/icons';
import { apiKey, useApiQuery } from '../../lib/query';
import { type CheckState, CheckStatus } from './check-status';

const SEVERITIES = ['critical', 'high', 'medium', 'low', 'unknown'] as const;
type Severity = (typeof SEVERITIES)[number];
const VARIANT = {
  critical: 'destructive',
  high: 'destructive',
  medium: 'warning',
  low: 'secondary',
  unknown: 'outline',
} as const;
const KIND_LABEL = {
  dependabot: 'Dependabot',
  'code-scanning': 'Code scanning',
  'secret-scanning': 'Secret scanning',
  issue: 'Security issue',
} as const;

export type AlertsDashboard = {
  totals: Record<Severity, number>;
  repos: {
    repo: string;
    counts: Record<Severity, number>;
    alerts: {
      kind: keyof typeof KIND_LABEL;
      number: number;
      severity: Severity;
      title: string;
      location: string | null;
      url: string;
      fixUrl: string | null;
      ageDays: number;
    }[];
  }[];
  trend: { day: string; total: number }[];
  unreadable: { repo: string; kinds: (keyof typeof KIND_LABEL)[] }[];
  check: CheckState;
};

const PATH = '/api/security/alerts';
const short = (repo: string) => repo.slice(repo.indexOf('/') + 1);
const age = (days: number) => (days < 1 ? 'today' : days === 1 ? '1 day old' : `${days} days old`);

// The open alerts of every repo in one place: counts by severity, the trend, and each repo's alerts with a link to the
// alert and to its fix pull request. Secret scanning shows only the secret type, never a value. Lists the token could
// not read are named, so missing alerts are never shown as none.
export function AlertsPanel() {
  const dashboard = useApiQuery<AlertsDashboard>(apiKey(PATH), PATH);
  if (dashboard.isPending) return <LoadingRegion label="Loading security alerts" />;
  if (dashboard.isError)
    return (
      <LoadFailed message={dashboard.error.message} onRetry={() => void dashboard.refetch()} />
    );
  const { totals, repos, trend, unreadable, check } = dashboard.data;
  const status = <CheckStatus label="Alert check" check={check} />;
  const notRead = unreadable.length > 0 && (
    <AlertBanner>
      Some alerts could not be read, so they are not counted. Check the GitHub token permissions.
      {unreadable.map(({ repo, kinds }) => (
        <span key={repo} className="block">
          {short(repo)}: {kinds.map((kind) => KIND_LABEL[kind]).join(', ')}
        </span>
      ))}
    </AlertBanner>
  );
  if (repos.length === 0)
    return (
      <div className="flex flex-col gap-3">
        {status}
        {notRead ||
          (check.lastSuccessAt && (
            <EmptyState
              title="No open security alerts"
              description="Alerts are read once a day, once the GitHub read token is set."
            />
          ))}
      </div>
    );
  return (
    <div className="flex flex-col gap-4">
      {status}
      {notRead}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        {SEVERITIES.map((severity) => (
          <StatCard
            key={severity}
            label={
              severity === 'unknown' ? 'Unrated' : severity[0].toUpperCase() + severity.slice(1)
            }
            value={String(totals[severity])}
            unit="open"
            icon={<LockedIcon aria-hidden className="size-4" />}
            foot={`${repos.filter((r) => r.counts[severity] > 0).length} repos`}
          />
        ))}
      </div>
      {trend.length >= 2 && (
        <LineChart
          title="Open alerts, last 30 days"
          data={trend.map((p) => ({ label: p.day, value: p.total }))}
          valueLabel="Open alerts"
        />
      )}
      {repos.map(({ repo, counts, alerts }) => (
        <section key={repo} aria-label={`${short(repo)} alerts`} className="flex flex-col gap-1">
          <h3>
            {short(repo)}{' '}
            <span className="text-caption text-muted-foreground">
              ({alerts.length}
              {SEVERITIES.filter((s) => counts[s] > 0)
                .map((s) => ` · ${counts[s]} ${s}`)
                .join('')}
              )
            </span>
          </h3>
          <List aria-label={`${short(repo)} open alerts`}>
            {alerts.map((alert) => (
              <ListItem
                key={`${alert.kind}-${alert.number}`}
                className="flex-wrap items-start py-3"
              >
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <ExternalLink href={alert.url}>{alert.title}</ExternalLink>
                  <p className="text-caption text-muted-foreground">
                    {[KIND_LABEL[alert.kind], alert.location, age(alert.ageDays)]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                  {alert.fixUrl && (
                    <ExternalLink href={alert.fixUrl}>Fix pull request</ExternalLink>
                  )}
                </div>
                <Badge variant={VARIANT[alert.severity]}>
                  {alert.severity === 'unknown' ? 'Unrated' : alert.severity}
                </Badge>
              </ListItem>
            ))}
          </List>
        </section>
      ))}
    </div>
  );
}
