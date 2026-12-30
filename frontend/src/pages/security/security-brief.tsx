import { Markdown } from '../../components/markdown/markdown';
import { QueryResult } from '../../components/query-result/query-result';
import { apiKey, useApiQuery } from '../../lib/query';

export type SecurityBriefData = { day: string; text: string; createdAt: string };

const BRIEF_PATH = '/api/security/brief';

/** The private brief (#200): what to upgrade first. */
export function SecurityBrief() {
  const brief = useApiQuery<{ brief: SecurityBriefData | null }>(apiKey(BRIEF_PATH), BRIEF_PATH);
  return (
    <QueryResult query={brief} label="Loading the security brief">
      {(data) =>
        data.brief ? (
          <section aria-label="Security brief" className="flex flex-col gap-2">
            <Markdown lang="ko" headingStart={3}>
              {data.brief.text}
            </Markdown>
            <p className="text-caption text-muted-foreground">
              Written by AI on {data.brief.day} from the open findings below. A new one is made when
              they change.
            </p>
          </section>
        ) : (
          <p className="text-body-sm text-muted-foreground">
            No brief now. One is made in the morning when my repos have open findings.
          </p>
        )
      }
    </QueryResult>
  );
}
