import { useState } from 'react';

import { Disclosure } from '../../components/disclosure/disclosure';
import { ExternalLink } from '../../components/external-link/external-link';
import { Markdown } from '../../components/markdown/markdown';
import { QueryResult } from '../../components/query-result/query-result';
import { SourceText } from '../../components/source-text/source-text';
import { Button } from '../../components/ui/button';
import { EmptyState } from '../../components/ui/empty-state';
import { apiKey, useApiQuery } from '../../lib/query';

export type DeepReadWeek = {
  week: string;
  older: string | null;
  newer: string | null;
  articles: {
    title: string;
    url: string;
    author: string | null;
    minutes: number;
    notes: string;
  }[];
};

const DEEP_READS_PATH = '/api/deep-reads';

export function DeepReadPage() {
  const [week, setWeek] = useState<string | null>(null);
  const deepRead = useApiQuery<{ deepRead: DeepReadWeek | null }>(
    apiKey(DEEP_READS_PATH, week),
    week ? `${DEEP_READS_PATH}?week=${week}` : DEEP_READS_PATH,
  );
  return (
    <section aria-labelledby="deep-read-title" className="flex flex-col gap-4">
      <h1 id="deep-read-title">Deep read</h1>
      <p className="text-body text-muted-foreground">
        Study notes from five long technical articles, made every Saturday morning.
      </p>
      <QueryResult query={deepRead} label="Loading the notes">
        {(data) => <Body value={data.deepRead} onWeek={setWeek} />}
      </QueryResult>
    </section>
  );
}

function Body({ value, onWeek }: { value: DeepReadWeek | null; onWeek: (week: string) => void }) {
  if (!value)
    return (
      <EmptyState title="No notes yet" description="The first ones are made on Saturday morning." />
    );
  const { older, newer } = value;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-body-sm">Week of {value.week}</p>
        <Button variant="outline" disabled={!older} onClick={() => older && onWeek(older)}>
          Older
        </Button>
        <Button variant="outline" disabled={!newer} onClick={() => newer && onWeek(newer)}>
          Newer
        </Button>
      </div>
      <p className="text-caption text-muted-foreground">
        Written by AI from articles on DEV Community. Open the article before you rely on a detail.
      </p>
      {value.articles.map((article) => (
        <article
          key={article.url}
          aria-label={article.title}
          className="flex flex-col items-start gap-1"
        >
          <h2 className="text-body">
            <ExternalLink href={article.url}>
              <SourceText text={article.title} />
            </ExternalLink>
          </h2>
          <p className="text-caption text-muted-foreground">
            {[article.author, 'DEV Community', `${article.minutes} min read`]
              .filter(Boolean)
              .join(' · ')}
          </p>
          <Disclosure summary="Study notes" className="w-full">
            <Markdown lang="ko" headingStart={3}>
              {article.notes}
            </Markdown>
          </Disclosure>
        </article>
      ))}
    </div>
  );
}
