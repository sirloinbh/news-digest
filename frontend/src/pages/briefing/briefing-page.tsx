import { ExternalLink } from '../../components/external-link/external-link';
import { List, ListItem } from '../../components/list/list';
import { Markdown } from '../../components/markdown/markdown';
import { QueryResult } from '../../components/query-result/query-result';
import { SourceText } from '../../components/source-text/source-text';
import { EmptyState } from '../../components/ui/empty-state';
import { apiKey, useApiQuery } from '../../lib/query';
import { onOpen, useStoryState } from '../feed/story-state';

type BriefingStory = {
  id: number;
  title: string;
  url: string;
  summary: string | null;
  sources: string[];
};
export type Briefing = {
  day: string;
  topics: { dev: BriefingStory[]; security: BriefingStory[]; economy: BriefingStory[] };
  notified: boolean;
  /** The written page of the day; null when none was made. */
  brief: { text: string; createdAt: string } | null;
};

const BRIEFING_PATH = '/api/briefing';
const SECTIONS = [
  { topic: 'dev', title: 'Developer' },
  { topic: 'security', title: 'Security' },
  { topic: 'economy', title: 'Economy' },
] as const;

export function BriefingPage() {
  const briefing = useApiQuery<{ briefing: Briefing | null }>(apiKey(BRIEFING_PATH), BRIEFING_PATH);
  return (
    <section aria-labelledby="briefing-title" className="flex flex-col gap-4">
      <h1 id="briefing-title">Briefing</h1>
      <p className="text-body text-muted-foreground">
        The news of the day on one page and the top stories of each topic, made every morning.
      </p>
      <QueryResult query={briefing} label="Loading the briefing">
        {(data) => <Body value={data.briefing} />}
      </QueryResult>
    </section>
  );
}

function Story({ story }: { story: BriefingStory }) {
  const state = useStoryState(story.id, { mayBeGone: true });
  return (
    <ListItem className="flex-col items-start gap-1 py-3">
      <ExternalLink href={story.url} {...onOpen(() => state.mutate({ read: true }))}>
        <SourceText text={story.title} />
      </ExternalLink>
      {story.summary && (
        <p lang="ko" className="text-body-sm whitespace-pre-line">
          {story.summary}
        </p>
      )}
      <p className="text-caption text-muted-foreground">{story.sources.join(', ')}</p>
    </ListItem>
  );
}

function Body({ value }: { value: Briefing | null }) {
  if (!value)
    return (
      <EmptyState
        title="No briefing yet"
        description="The first one is made at the next morning run."
      />
    );
  return (
    <div className="flex flex-col gap-4">
      <p className="text-caption text-muted-foreground">{value.day}</p>
      {value.brief && (
        <section aria-label="Morning brief" className="flex flex-col gap-2">
          <Markdown lang="ko">{value.brief.text}</Markdown>
          <p className="text-caption text-muted-foreground">
            Written by AI from titles and short summaries. Open a source before you rely on it.
          </p>
        </section>
      )}
      {SECTIONS.map(({ topic, title }) => (
        <section key={topic} aria-label={title} className="flex flex-col gap-2">
          <h2>{title}</h2>
          {value.topics[topic].length === 0 ? (
            <p className="text-body-sm text-muted-foreground">Nothing in this topic yet.</p>
          ) : (
            <List aria-label={`${title} stories`}>
              {value.topics[topic].map((story) => (
                <Story key={story.id} story={story} />
              ))}
            </List>
          )}
        </section>
      ))}
    </div>
  );
}
