import { Disclosure } from '../../components/disclosure/disclosure';
import { ExternalLink } from '../../components/external-link/external-link';
import { List, ListItem } from '../../components/list/list';
import { LoadFailed, LoadingRegion } from '../../components/load-state/load-state';
import { Badge } from '../../components/ui/badge';
import { EmptyState } from '../../components/ui/empty-state';
import { apiKey, useApiQuery } from '../../lib/query';
import { type CheckState, CheckStatus } from './check-status';

export type CriticalItem = {
  kind: 'dependency' | 'alert';
  id: number;
  repo: string;
  title: string;
  exploited: boolean;
  url: string;
  draft: { title: string; body: string };
};

const PATH = '/api/security/critical';

// What needs a fix now: critical or known-exploited findings in my repos, each with a ready issue text (title and
// body with the repo, package and fix version) to copy into a new issue.
export function CriticalList() {
  const critical = useApiQuery<{
    critical: CriticalItem[];
    checks: { dependencies: CheckState; alerts: CheckState };
  }>(apiKey(PATH), PATH);
  if (critical.isPending) return <LoadingRegion label="Loading critical findings" />;
  if (critical.isError)
    return <LoadFailed message={critical.error.message} onRetry={() => void critical.refetch()} />;
  const { checks } = critical.data;
  const status = (
    <div className="flex flex-col gap-1">
      <CheckStatus label="Dependency check" check={checks.dependencies} />
      <CheckStatus label="Alert check" check={checks.alerts} />
    </div>
  );
  if (critical.data.critical.length === 0)
    return (
      <div className="flex flex-col gap-3">
        {status}
        {checks.dependencies.lastSuccessAt && checks.alerts.lastSuccessAt && (
          <EmptyState
            title="Nothing critical in my repos"
            description="Critical or known-exploited findings show up here with a ready issue text."
          />
        )}
      </div>
    );
  const list = (
    <List aria-label="Critical findings">
      {critical.data.critical.map((item) => (
        <ListItem key={`${item.kind}-${item.id}`} className="flex-col items-stretch gap-2 py-3">
          <div className="flex flex-wrap items-start gap-2">
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <ExternalLink href={item.url}>{item.title}</ExternalLink>
              <p className="text-caption text-muted-foreground">
                {item.repo.slice(item.repo.indexOf('/') + 1)}
              </p>
            </div>
            <Badge variant="destructive">Critical</Badge>
            {item.exploited && <Badge variant="destructive">Exploited</Badge>}
          </div>
          <Disclosure summary="Issue text">
            <div className="flex flex-col gap-2 p-3">
              <p className="font-medium">{item.draft.title}</p>
              <pre className="text-caption break-words whitespace-pre-wrap">{item.draft.body}</pre>
            </div>
          </Disclosure>
        </ListItem>
      ))}
    </List>
  );
  return (
    <div className="flex flex-col gap-3">
      {status}
      {list}
    </div>
  );
}
