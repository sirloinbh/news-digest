import { BookmarkIcon } from 'lucide-react';
import { useDeferredValue, useState } from 'react';
import { useNavigate } from 'react-router';

import { ExternalLink } from '../../components/external-link/external-link';
import { List, ListItem } from '../../components/list/list';
import { LoadFailed, LoadingRegion } from '../../components/load-state/load-state';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { EmptyState } from '../../components/ui/empty-state';
import { Input } from '../../components/ui/input';
import { Label } from '../../components/ui/label';
import { SegmentedControl } from '../../components/ui/segmented-control';
import { healthText, useHealth } from '../../health';
import { apiKey, useApiMutation, useApiQuery } from '../../lib/query';
import { cn } from '../../lib/utils';

export type FeedItem = {
  id: number;
  title: string;
  url: string;
  /** The Korean summary, or null while there is none: then only the title and link show. */
  summary: string | null;
  tags: string[];
  sources: string[];
  hotScore: number;
  publishedAt: string | null;
  read: boolean;
  bookmarked: boolean;
};

const FEED_PATH = '/api/feed';
const PAGE_SIZE = 30;

// Jobs are postings with their own screen, so that tab only leads there.
const TABS = [
  { value: 'dev', label: 'Developer' },
  { value: 'jobs', label: 'Jobs' },
  { value: 'security', label: 'Security' },
  { value: 'economy', label: 'Economy' },
] as const;
type Tab = (typeof TABS)[number]['value'];
type Topic = Exclude<Tab, 'jobs'>;

const VIEWS = [
  { value: 'all', label: 'All' },
  { value: 'unread', label: 'Unread' },
  { value: 'bookmarked', label: 'Bookmarked' },
] as const;
type View = (typeof VIEWS)[number]['value'];

const day = (iso: string | null) => (iso ? iso.slice(0, 10) : 'No date');

function Story({ item, onChanged }: { item: FeedItem; onChanged: () => void }) {
  const state = useApiMutation<unknown, { read?: boolean; bookmarked?: boolean }>(
    (body) => ({ path: `${FEED_PATH}/${item.id}/state`, method: 'PUT', body }),
    { onSuccess: onChanged },
  );
  return (
    <ListItem className="items-start py-3">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex items-start gap-2">
          {!item.read && (
            <span
              role="img"
              aria-label="Unread"
              className="mt-4 size-2 shrink-0 rounded-full bg-primary"
            />
          )}
          <ExternalLink
            href={item.url}
            className={cn(item.read && 'text-muted-foreground')}
            onClick={() => {
              if (!item.read) state.mutate({ read: true });
            }}
            onAuxClick={() => {
              if (!item.read) state.mutate({ read: true });
            }}
          >
            {item.title}
          </ExternalLink>
        </div>
        {item.summary && (
          <p className="text-body-sm whitespace-pre-line text-foreground">{item.summary}</p>
        )}
        <p className="text-caption text-muted-foreground">
          {[item.sources.join(', '), day(item.publishedAt)].filter(Boolean).join(' · ')}
        </p>
        {item.tags.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {item.tags.map((tag) => (
              <Badge key={tag} variant="outline">
                {tag}
              </Badge>
            ))}
          </div>
        )}
      </div>
      <Button
        variant="ghost"
        size="icon"
        aria-pressed={item.bookmarked}
        aria-label={item.bookmarked ? `Remove bookmark: ${item.title}` : `Bookmark: ${item.title}`}
        disabled={state.isPending}
        onClick={() => state.mutate({ bookmarked: !item.bookmarked })}
      >
        <BookmarkIcon aria-hidden="true" className={cn(item.bookmarked && 'fill-current')} />
      </Button>
    </ListItem>
  );
}

function Stories({
  topic,
  view,
  query,
  limit,
  onMore,
}: {
  topic: Topic;
  view: View;
  query: string;
  limit: number;
  onMore: () => void;
}) {
  const params = new URLSearchParams({ topic, limit: String(limit) });
  if (query) params.set('q', query);
  if (view === 'unread') params.set('unread', 'true');
  if (view === 'bookmarked') params.set('bookmarked', 'true');
  const path = `${FEED_PATH}?${params.toString()}`;
  const feed = useApiQuery<{ items: FeedItem[] }>(
    apiKey(FEED_PATH, topic, view, query, limit),
    path,
  );
  if (feed.isPending) return <LoadingRegion label="Loading stories" />;
  if (feed.isError)
    return <LoadFailed message={feed.error.message} onRetry={() => void feed.refetch()} />;
  const { items } = feed.data;
  if (items.length === 0)
    return (
      <EmptyState
        title={query || view !== 'all' ? 'No stories match' : 'No stories yet'}
        description={
          query || view !== 'all'
            ? 'Try another search or filter.'
            : 'Sources are collected every few hours.'
        }
      />
    );
  return (
    <div className="flex flex-col gap-3">
      <List aria-label="Stories">
        {items.map((item) => (
          <Story key={item.id} item={item} onChanged={() => void feed.refetch()} />
        ))}
      </List>
      {items.length >= limit && (
        <Button variant="outline" onClick={onMore}>
          Show more
        </Button>
      )}
    </div>
  );
}

export function FeedPage() {
  const navigate = useNavigate();
  const [topic, setTopic] = useState<Topic>('dev');
  const [view, setView] = useState<View>('all');
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(PAGE_SIZE);
  const query = useDeferredValue(search.trim());
  const reset = () => setLimit(PAGE_SIZE);
  const health = useHealth();
  return (
    <section aria-labelledby="feed-title" className="flex flex-col gap-4">
      <h1 id="feed-title">Feed</h1>
      <SegmentedControl<Tab>
        label="Topic"
        value={topic}
        onValueChange={(next) => {
          if (next === 'jobs') {
            void navigate('/jobs');
            return;
          }
          setTopic(next);
          reset();
        }}
        options={TABS}
      />
      <div className="flex flex-col gap-2">
        <Label htmlFor="feed-search">Search titles and summaries</Label>
        <Input
          id="feed-search"
          type="search"
          value={search}
          maxLength={80}
          onChange={(event) => {
            setSearch(event.target.value);
            reset();
          }}
        />
      </div>
      <SegmentedControl<View>
        label="Show"
        value={view}
        onValueChange={(next) => {
          setView(next);
          reset();
        }}
        options={VIEWS}
      />
      <Stories
        topic={topic}
        view={view}
        query={query}
        limit={limit}
        onMore={() => setLimit((current) => current + PAGE_SIZE)}
      />
      <p className="text-caption text-muted-foreground">
        Stories are ranked by how many sources carry them and how fresh they are. Summaries are
        short and made from the title only. Each story links to its source.
      </p>
      <p role="status" className="text-caption text-muted-foreground">
        {healthText(health)}
      </p>
    </section>
  );
}
