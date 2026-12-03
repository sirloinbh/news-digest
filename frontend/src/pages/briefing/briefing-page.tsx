import { ExternalLink } from '../../components/external-link/external-link';
import { List, ListItem } from '../../components/list/list';
import { LoadFailed, LoadingRegion } from '../../components/load-state/load-state';
import { EmptyState } from '../../components/ui/empty-state';
import { apiKey, useApiQuery } from '../../lib/query';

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
        The top stories of each topic, made every morning.
      </p>
      <Body briefing={briefing} />
    </section>
  );
}

function Body({
  briefing,
}: {
  briefing: ReturnType<typeof useApiQuery<{ briefing: Briefing | null }>>;
}) {
  if (briefing.isPending) return <LoadingRegion label="Loading the briefing" />;
  if (briefing.isError)
    return <LoadFailed message={briefing.error.message} onRetry={() => void briefing.refetch()} />;
  const value = briefing.data.briefing;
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
      {SECTIONS.map(({ topic, title }) => (
        <section key={topic} aria-label={title} className="flex flex-col gap-2">
          <h2>{title}</h2>
          {value.topics[topic].length === 0 ? (
            <p className="text-body-sm text-muted-foreground">Nothing in this topic yet.</p>
          ) : (
            <List aria-label={`${title} stories`}>
              {value.topics[topic].map((story) => (
                <ListItem key={story.id} className="flex-col items-start gap-1 py-3">
                  <ExternalLink href={story.url}>{story.title}</ExternalLink>
                  {story.summary && (
                    <p className="text-body-sm whitespace-pre-line">{story.summary}</p>
                  )}
                  <p className="text-caption text-muted-foreground">{story.sources.join(', ')}</p>
                </ListItem>
              ))}
            </List>
          )}
        </section>
      ))}
    </div>
  );
}
