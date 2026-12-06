import { BookmarkIcon } from 'lucide-react';
import { type FormEvent, useDeferredValue, useState } from 'react';
import { useNavigate } from 'react-router';

import { BusyButton } from '../../components/busy-button/busy-button';
import { Disclosure } from '../../components/disclosure/disclosure';
import { ExternalLink } from '../../components/external-link/external-link';
import { List, ListItem } from '../../components/list/list';
import { LoadFailed, LoadingRegion } from '../../components/load-state/load-state';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { EmptyState } from '../../components/ui/empty-state';
import { Input } from '../../components/ui/input';
import { Label } from '../../components/ui/label';
import { Notice } from '../../components/ui/notice';
import { SegmentedControl } from '../../components/ui/segmented-control';
import { healthText, useHealth } from '../../health';
import { apiKey, useApiMutation, useApiQuery } from '../../lib/query';
import { useNotice } from '../../lib/use-notice';
import { cn } from '../../lib/utils';
import { IndicatorsPanel } from './indicators-panel';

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
  /** Mentions one of my stack keywords. */
  stack: boolean;
  /** Names a security I hold in mock-trading. */
  held: boolean;
};
type FeedSettings = { stack: string[]; muted: string[] };

const FEED_PATH = '/api/feed';
const SETTINGS_PATH = '/api/feed-settings';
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
            className={cn('min-w-0 wrap-anywhere', item.read && 'text-muted-foreground')}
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
          <p className="text-body-sm wrap-anywhere whitespace-pre-line text-foreground">
            {item.summary}
          </p>
        )}
        <p className="text-caption text-muted-foreground">
          {[item.sources.join(', '), day(item.publishedAt)].filter(Boolean).join(' · ')}
        </p>
        {(item.stack || item.held || item.tags.length > 0) && (
          <div className="flex flex-wrap gap-1">
            {item.stack && <Badge variant="secondary">My stack</Badge>}
            {item.held && <Badge variant="default">Held</Badge>}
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

const words = (text: string) =>
  text
    .split(',')
    .map((word) => word.trim())
    .filter(Boolean);

function SettingsForm({ settings }: { settings: FeedSettings }) {
  const { notice, status, error, clear } = useNotice();
  const [stack, setStack] = useState(settings.stack.join(', '));
  const [muted, setMuted] = useState(settings.muted.join(', '));
  const save = useApiMutation<FeedSettings, FeedSettings>(
    (body) => ({ path: SETTINGS_PATH, method: 'PUT', body }),
    {
      invalidate: [apiKey(SETTINGS_PATH), apiKey(FEED_PATH)],
      onSuccess: () => status('Saved. The feed uses the new words now.'),
      onError: error,
    },
  );
  const submit = (event: FormEvent) => {
    event.preventDefault();
    clear();
    save.mutate({ stack: words(stack), muted: words(muted) });
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-3" aria-label="Stack and muted words">
      <div className="flex flex-col gap-1">
        <Label htmlFor="feed-stack">My stack (separated by commas)</Label>
        <Input id="feed-stack" value={stack} onChange={(event) => setStack(event.target.value)} />
        <p className="text-caption text-muted-foreground">
          A story that mentions one gets a badge and ranks higher.
        </p>
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor="feed-muted">Muted words (separated by commas)</Label>
        <Input id="feed-muted" value={muted} onChange={(event) => setMuted(event.target.value)} />
        <p className="text-caption text-muted-foreground">
          A story that mentions one is hidden, except in your bookmarks.
        </p>
      </div>
      <div className="flex items-center gap-3">
        <BusyButton type="submit" busy={save.isPending} busyLabel="Saving">
          Save words
        </BusyButton>
      </div>
      <Notice notice={notice} />
    </form>
  );
}

function Customize() {
  const settings = useApiQuery<FeedSettings>(apiKey(SETTINGS_PATH), SETTINGS_PATH);
  return (
    <Disclosure summary="Stack and muted words">
      {settings.isPending && <LoadingRegion label="Loading settings" />}
      {settings.isError && (
        <LoadFailed message={settings.error.message} onRetry={() => void settings.refetch()} />
      )}
      {settings.data && <SettingsForm settings={settings.data} />}
    </Disclosure>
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
      {topic === 'economy' && <IndicatorsPanel />}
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
      <Customize />
      <p className="text-caption text-muted-foreground">
        Stories are ranked by how many sources carry them and how fresh they are; ones about my
        stack rank higher. Summaries are short and made from the title only. Each story links to its
        source.
      </p>
      <p role="status" className="text-caption text-muted-foreground">
        {healthText(health)}
      </p>
    </section>
  );
}
