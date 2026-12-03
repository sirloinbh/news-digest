import { useState } from 'react';

import { ExternalLink } from '../../components/external-link/external-link';
import { List, ListItem } from '../../components/list/list';
import { LoadFailed, LoadingRegion } from '../../components/load-state/load-state';
import { Badge } from '../../components/ui/badge';
import { EmptyState } from '../../components/ui/empty-state';
import { SegmentedControl } from '../../components/ui/segmented-control';
import { apiKey, useApiQuery } from '../../lib/query';

export type Severity = 'critical' | 'high' | 'medium' | 'low' | 'unknown';
export type Advisory = {
  id: number;
  source: string;
  advisoryId: string;
  cveId: string | null;
  title: string;
  severity: Severity;
  cvss: number | null;
  url: string;
  publishedAt: string | null;
  packages: { ecosystem: string; name: string; range: string | null; fixed: string | null }[];
  exploited: boolean;
};
export type News = {
  id: number;
  source: string;
  title: string;
  url: string;
  publishedAt: string | null;
  cveIds: string[];
};

const ADVISORIES_PATH = '/api/security/advisories';
const NEWS_PATH = '/api/security/news';
const SEVERITY_VARIANT = {
  critical: 'destructive',
  high: 'destructive',
  medium: 'warning',
  low: 'secondary',
  unknown: 'outline',
} as const;
const SEVERITY_FILTERS = [
  { value: 'all', label: 'All' },
  { value: 'critical', label: 'Critical' },
  { value: 'high', label: 'High' },
  { value: 'medium', label: 'Medium' },
  { value: 'low', label: 'Low' },
] as const;
type Filter = (typeof SEVERITY_FILTERS)[number]['value'];

const day = (iso: string | null) => (iso ? iso.slice(0, 10) : 'No date');

function Advisories({ filter }: { filter: Filter }) {
  const path = filter === 'all' ? ADVISORIES_PATH : `${ADVISORIES_PATH}?severity=${filter}`;
  const advisories = useApiQuery<{ advisories: Advisory[] }>(apiKey(ADVISORIES_PATH, filter), path);
  if (advisories.isPending) return <LoadingRegion label="Loading advisories" />;
  if (advisories.isError)
    return (
      <LoadFailed message={advisories.error.message} onRetry={() => void advisories.refetch()} />
    );
  if (advisories.data.advisories.length === 0)
    return (
      <EmptyState title="No advisories yet" description="They are collected every few hours." />
    );
  return (
    <List aria-label="Advisories">
      {advisories.data.advisories.map((advisory) => (
        <ListItem key={advisory.id} className="flex-wrap items-start py-3">
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <ExternalLink href={advisory.url}>{advisory.title}</ExternalLink>
            <p className="text-caption text-muted-foreground">
              {[
                advisory.cveId ?? advisory.advisoryId,
                advisory.source,
                day(advisory.publishedAt),
              ].join(' · ')}
            </p>
            {advisory.packages.length > 0 && (
              <p className="text-caption text-muted-foreground">
                {advisory.packages
                  .slice(0, 3)
                  .map((p) => `${p.name}${p.fixed ? ` (fixed in ${p.fixed})` : ''}`)
                  .join(', ')}
                {advisory.packages.length > 3 ? ` and ${advisory.packages.length - 3} more` : ''}
              </p>
            )}
          </div>
          <div className="flex flex-wrap gap-1">
            <Badge variant={SEVERITY_VARIANT[advisory.severity]}>
              {advisory.severity === 'unknown' ? 'Severity unknown' : advisory.severity}
              {advisory.cvss !== null ? ` ${advisory.cvss}` : ''}
            </Badge>
            {advisory.exploited && <Badge variant="destructive">Exploited</Badge>}
          </div>
        </ListItem>
      ))}
    </List>
  );
}

function SecurityNews() {
  const news = useApiQuery<{ news: News[] }>(apiKey(NEWS_PATH), NEWS_PATH);
  if (news.isPending) return <LoadingRegion label="Loading security news" />;
  if (news.isError)
    return <LoadFailed message={news.error.message} onRetry={() => void news.refetch()} />;
  if (news.data.news.length === 0)
    return (
      <EmptyState title="No security news yet" description="Feeds are read every two hours." />
    );
  return (
    <List aria-label="Security news">
      {news.data.news.map((article) => (
        <ListItem key={article.id} className="flex-wrap items-start py-3">
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <ExternalLink href={article.url}>{article.title}</ExternalLink>
            <p className="text-caption text-muted-foreground">
              {article.source} · {day(article.publishedAt)}
            </p>
          </div>
          {article.cveIds.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {article.cveIds.slice(0, 3).map((cve) => (
                <Badge key={cve} variant="outline">
                  {cve}
                </Badge>
              ))}
            </div>
          )}
        </ListItem>
      ))}
    </List>
  );
}

export function SecurityPage() {
  const [filter, setFilter] = useState<Filter>('all');
  return (
    <section aria-labelledby="security-title" className="flex flex-col gap-4">
      <h1 id="security-title">Security</h1>
      <p className="text-body text-muted-foreground">
        Security news and npm advisories, with one severity scale for every source. An advisory is
        marked Exploited when the CISA list of known exploited vulnerabilities has its CVE.
      </p>
      <h2>Advisories</h2>
      <SegmentedControl
        label="Severity"
        value={filter}
        onValueChange={setFilter}
        options={SEVERITY_FILTERS}
      />
      <Advisories filter={filter} />
      <h2>News</h2>
      <SecurityNews />
      <p className="text-caption text-muted-foreground">
        Sources: GitHub Advisory Database (CC BY 4.0), CISA Known Exploited Vulnerabilities, The
        Hacker News and BleepingComputer. Each item links to its source.
      </p>
    </section>
  );
}
