import { useState } from 'react';

import { ExternalLink } from '../../components/external-link/external-link';
import { List } from '../../components/list/list';
import { LoadMore } from '../../components/long-list/load-more';
import { QueryResult } from '../../components/query-result/query-result';
import { RecordRow } from '../../components/record-row/record-row';
import { Badge } from '../../components/ui/badge';
import { EmptyState } from '../../components/ui/empty-state';
import { SegmentedControl } from '../../components/ui/segmented-control';
import { dayOf } from '../../day';
import { apiKey, useApiQuery } from '../../lib/query';
import { AlertsPanel } from './alerts-panel';
import { type CheckState, CheckStatus } from './check-status';
import { CriticalList } from './critical-list';
import { SecurityBrief } from './security-brief';

type Severity = 'critical' | 'high' | 'medium' | 'low' | 'unknown';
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
  /** Repos (`owner/repo`) whose installed packages this advisory affects. */
  affects: string[];
};
type RepoFinding = {
  package: string;
  version: string;
  dev: boolean;
  osvId: string;
  summary: string;
  severity: Severity;
  cveId: string | null;
  url: string;
};
type RepoFindings = { repo: string; findings: RepoFinding[] };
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
const DEPENDENCIES_PATH = '/api/security/dependencies';
/** Advisories shown at first and added by each "Show more"; the server sends up to 200. */
const ADVISORY_STEP = 20;
const shortRepo = (repo: string) => repo.slice(repo.indexOf('/') + 1);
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

function Advisories({ filter }: { filter: Filter }) {
  const path = filter === 'all' ? ADVISORIES_PATH : `${ADVISORIES_PATH}?severity=${filter}`;
  const advisories = useApiQuery<{ advisories: Advisory[] }>(apiKey(ADVISORIES_PATH, filter), path);
  return (
    <QueryResult query={advisories} label="Loading advisories">
      {(data) => <AdvisoryList advisories={data.advisories} />}
    </QueryResult>
  );
}

function AdvisoryList({ advisories }: { advisories: Advisory[] }) {
  const [shown, setShown] = useState(ADVISORY_STEP);
  if (advisories.length === 0)
    return (
      <EmptyState title="No advisories yet" description="They are collected every few hours." />
    );
  return (
    <div className="flex flex-col gap-3">
      <List aria-label="Advisories">
        {advisories.slice(0, shown).map((advisory) => (
          <RecordRow
            key={advisory.id}
            aside={
              <>
                <Badge variant={SEVERITY_VARIANT[advisory.severity]}>
                  {advisory.severity === 'unknown' ? 'Severity unknown' : advisory.severity}
                  {advisory.cvss !== null ? ` ${advisory.cvss}` : ''}
                </Badge>
                {advisory.exploited && <Badge variant="destructive">Exploited</Badge>}
                {advisory.affects.map((repo) => (
                  <Badge key={repo} variant="warning">
                    Affects {shortRepo(repo)}
                  </Badge>
                ))}
              </>
            }
          >
            <ExternalLink href={advisory.url}>{advisory.title}</ExternalLink>
            <p className="text-caption text-muted-foreground">
              {[
                advisory.cveId ?? advisory.advisoryId,
                advisory.source,
                dayOf(advisory.publishedAt),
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
          </RecordRow>
        ))}
      </List>
      {advisories.length > ADVISORY_STEP && (
        <LoadMore
          label="Show more"
          hasMore={shown < advisories.length}
          loadedCount={advisories.length}
          onLoadMore={() => setShown(shown + ADVISORY_STEP)}
        />
      )}
    </div>
  );
}

type DependencyCheck = { repos: RepoFindings[]; check: CheckState };

function Dependencies() {
  const dependencies = useApiQuery<DependencyCheck>(apiKey(DEPENDENCIES_PATH), DEPENDENCIES_PATH);
  return (
    <QueryResult query={dependencies} label="Loading dependency findings">
      {(data) => <RepoList {...data} />}
    </QueryResult>
  );
}

function RepoList({ repos, check }: DependencyCheck) {
  const status = <CheckStatus label="Dependency check" check={check} />;
  if (repos.length === 0)
    return (
      <div className="flex flex-col gap-3">
        {status}
        {check.lastSuccessAt && (
          <EmptyState
            title="No known vulnerabilities in my repos"
            description="The lockfiles are checked once a day, once the GitHub read token is set."
          />
        )}
      </div>
    );
  return (
    <div className="flex flex-col gap-3">
      {status}
      {repos.map(({ repo, findings }) => (
        <section key={repo} aria-label={shortRepo(repo)} className="flex flex-col gap-1">
          <h3>
            {shortRepo(repo)}{' '}
            <span className="text-caption text-muted-foreground">({findings.length})</span>
          </h3>
          <List aria-label={`${shortRepo(repo)} findings`}>
            {findings.map((finding) => (
              <RecordRow
                key={`${finding.package}@${finding.version}/${finding.osvId}`}
                aside={
                  <Badge variant={SEVERITY_VARIANT[finding.severity]}>
                    {finding.severity === 'unknown' ? 'Severity unknown' : finding.severity}
                  </Badge>
                }
              >
                <ExternalLink href={finding.url}>
                  {finding.package} {finding.version}
                </ExternalLink>
                <p className="text-caption text-muted-foreground">
                  {[
                    finding.cveId ?? finding.osvId,
                    finding.summary,
                    finding.dev ? 'dev dependency' : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              </RecordRow>
            ))}
          </List>
        </section>
      ))}
    </div>
  );
}

function SecurityNews() {
  const news = useApiQuery<{ news: News[] }>(apiKey(NEWS_PATH), NEWS_PATH);
  return (
    <QueryResult query={news} label="Loading security news">
      {(data) => <NewsList news={data.news} />}
    </QueryResult>
  );
}

function NewsList({ news }: { news: News[] }) {
  if (news.length === 0)
    return (
      <EmptyState title="No security news yet" description="Feeds are read every two hours." />
    );
  return (
    <List aria-label="Security news">
      {news.map((article) => (
        <RecordRow
          key={article.id}
          aside={
            article.cveIds.length > 0 &&
            article.cveIds.slice(0, 3).map((cve) => (
              <Badge key={cve} variant="outline">
                {cve}
              </Badge>
            ))
          }
        >
          <ExternalLink href={article.url}>{article.title}</ExternalLink>
          <p className="text-caption text-muted-foreground">
            {article.source} · {dayOf(article.publishedAt)}
          </p>
        </RecordRow>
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
      <h2>Brief</h2>
      <SecurityBrief />
      <h2>Needs a fix now</h2>
      <CriticalList />
      <h2>Alerts in my repos</h2>
      <AlertsPanel />
      <h2>My repos</h2>
      <Dependencies />
      <h2>Advisories</h2>
      <SegmentedControl
        label="Severity"
        value={filter}
        onValueChange={setFilter}
        options={SEVERITY_FILTERS}
      />
      {/* The key starts another severity at its first rows again. */}
      <Advisories key={filter} filter={filter} />
      <h2>News</h2>
      <SecurityNews />
      <p className="text-caption text-muted-foreground">
        Sources: GitHub Advisory Database (CC BY 4.0), CISA Known Exploited Vulnerabilities, OSV.dev
        (each entry names its own database), The Hacker News and BleepingComputer. Each item links
        to its source.
      </p>
    </section>
  );
}
