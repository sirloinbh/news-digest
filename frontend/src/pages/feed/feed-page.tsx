import { type InfiniteData, useInfiniteQuery } from '@tanstack/react-query';
import { BookmarkIcon, MailIcon, MailOpenIcon } from 'lucide-react';
import { type FormEvent, useEffect, useState } from 'react';
import { useNavigate } from 'react-router';

import { BusyButton } from '../../components/busy-button/busy-button';
import { Disclosure } from '../../components/disclosure/disclosure';
import { ExternalLink } from '../../components/external-link/external-link';
import { List, ListItem } from '../../components/list/list';
import { LoadFailed, LoadingRegion } from '../../components/load-state/load-state';
import { LoadMore } from '../../components/long-list/load-more';
import { QueryResult } from '../../components/query-result/query-result';
import { SourceText } from '../../components/source-text/source-text';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { EmptyState } from '../../components/ui/empty-state';
import { Input } from '../../components/ui/input';
import { Label } from '../../components/ui/label';
import { Notice } from '../../components/ui/notice';
import { SegmentedControl } from '../../components/ui/segmented-control';
import { dayOf } from '../../day';
import { healthText, useHealth } from '../../health';
import { type RequestError, requestJson } from '../../lib/api';
import { apiKey, useApiMutation, useApiQuery } from '../../lib/query';
import { useNotice } from '../../lib/use-notice';
import { cn } from '../../lib/utils';
import { PushControl } from '../push/push-control';
import { IndicatorsPanel } from './indicators-panel';
import { FEED_PATH, onOpen, useMarkAllRead, useStoryState } from './story-state';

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
type FeedAnswer = {
  items: FeedItem[];
  /** The server time just before the list was read; "Mark all as read" leaves later stories alone. */
  loadedAt: string;
};
type FeedSettings = { stack: string[]; muted: string[] };

const SETTINGS_PATH = '/api/feed-settings';
const PAGE_SIZE = 30;
/** The largest offset the API accepts (backend/src/feed/routes.ts). */
const MAX_OFFSET = 10_000;
const SEARCH_DELAY_MS = 300;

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

function Story({ item }: { item: FeedItem }) {
  const state = useStoryState(item.id);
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
            {...onOpen(() => {
              if (!item.read) state.mutate({ read: true });
            })}
          >
            <SourceText text={item.title} />
          </ExternalLink>
        </div>
        {item.summary && (
          <p lang="ko" className="text-body-sm wrap-anywhere whitespace-pre-line text-foreground">
            {item.summary}
          </p>
        )}
        <p className="text-caption text-muted-foreground">
          {[item.sources.join(', '), dayOf(item.publishedAt)].filter(Boolean).join(' · ')}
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
      <div className="flex shrink-0 flex-col sm:flex-row">
        <Button
          variant="ghost"
          size="icon"
          aria-label={item.read ? `Mark as unread: ${item.title}` : `Mark as read: ${item.title}`}
          disabled={state.isPending}
          onClick={() => state.mutate({ read: !item.read })}
        >
          {item.read ? <MailIcon aria-hidden="true" /> : <MailOpenIcon aria-hidden="true" />}
        </Button>
        <Button
          variant="ghost"
          size="icon"
          aria-pressed={item.bookmarked}
          aria-label={
            item.bookmarked ? `Remove bookmark: ${item.title}` : `Bookmark: ${item.title}`
          }
          disabled={state.isPending}
          onClick={() => state.mutate({ bookmarked: !item.bookmarked })}
        >
          <BookmarkIcon aria-hidden="true" className={cn(item.bookmarked && 'fill-current')} />
        </Button>
      </div>
    </ListItem>
  );
}

/** The loaded pages of the feed. A story that moved to a later page between two requests is listed once. */
function useFeed(topic: Topic, view: View, query: string) {
  const feed = useInfiniteQuery<
    FeedAnswer,
    RequestError,
    InfiniteData<FeedAnswer, number>,
    ReturnType<typeof apiKey>,
    number
  >({
    queryKey: apiKey(FEED_PATH, topic, view, query),
    queryFn: ({ pageParam, signal }) => {
      const params = new URLSearchParams({ topic, limit: String(PAGE_SIZE) });
      if (pageParam > 0) params.set('offset', String(pageParam));
      if (query) params.set('q', query);
      if (view === 'unread') params.set('unread', 'true');
      if (view === 'bookmarked') params.set('bookmarked', 'true');
      return requestJson<FeedAnswer>(`${FEED_PATH}?${params.toString()}`, { signal });
    },
    initialPageParam: 0,
    getNextPageParam: (last, _pages, offset) =>
      last.items.length < PAGE_SIZE || offset + PAGE_SIZE > MAX_OFFSET
        ? undefined
        : offset + PAGE_SIZE,
    // A new search keeps the old rows until its answer is there. Another tab or view does not: its rows differ in kind.
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[1] === topic && previousQuery.queryKey[2] === view
        ? previous
        : undefined,
  });
  const byId = new Map<number, FeedItem>();
  for (const page of feed.data?.pages ?? [])
    for (const item of page.items) if (!byId.has(item.id)) byId.set(item.id, item);
  return { feed, items: [...byId.values()] };
}

/**
 * Marks all stories of the topic as read, also the ones on pages that are not loaded yet. It stays on the cleared
 * Unread view, switched off, so the keyboard focus is not lost.
 */
function MarkAllRead({
  topic,
  loadedAt,
  empty,
}: {
  topic: Topic;
  loadedAt: string;
  empty: boolean;
}) {
  const markAll = useMarkAllRead();
  return (
    <BusyButton
      variant="outline"
      className="self-start"
      busy={markAll.isPending}
      busyLabel="Marking"
      aria-disabled={empty || undefined}
      onClick={() => {
        if (!empty) markAll.mutate({ topic, loadedAt });
      }}
    >
      <MailOpenIcon aria-hidden="true" />
      Mark all as read
    </BusyButton>
  );
}

function Stories({ topic, view, query }: { topic: Topic; view: View; query: string }) {
  const { feed, items } = useFeed(topic, view, query);
  // A failed next page or refresh keeps `data`, so only a first load that failed replaces the list.
  if (!feed.data && feed.isError)
    return <LoadFailed message={feed.error.message} onRetry={() => void feed.refetch()} />;
  if (!feed.data || (items.length === 0 && feed.isPlaceholderData))
    return <LoadingRegion label="Loading stories" />;
  // Not for a search or the bookmarks: the action is about the whole topic, which those lists do not show.
  const markAll = !query && !feed.isPlaceholderData && view !== 'bookmarked' && (
    <MarkAllRead topic={topic} loadedAt={feed.data.pages[0].loadedAt} empty={items.length === 0} />
  );
  if (items.length === 0)
    return (
      <div className="flex flex-col gap-3">
        {view === 'unread' && markAll}
        <EmptyState
          title={query || view !== 'all' ? 'No stories match' : 'No stories yet'}
          description={
            query || view !== 'all'
              ? 'Try another search or filter.'
              : 'Sources are collected every few hours.'
          }
        />
      </div>
    );
  return (
    <div className="flex flex-col gap-3">
      {markAll}
      {feed.isRefetchError && (
        <LoadFailed
          message={feed.error.message}
          onRetry={() => void feed.refetch()}
          pending={feed.isRefetching}
        />
      )}
      <List aria-label="Stories" aria-busy={feed.isPlaceholderData || undefined}>
        {items.map((item) => (
          <Story key={item.id} item={item} />
        ))}
      </List>
      {(feed.hasNextPage || feed.data.pages.length > 1) && (
        <LoadMore
          label="Show more"
          hasMore={feed.hasNextPage}
          loading={feed.isFetchingNextPage || feed.isPlaceholderData}
          error={feed.isFetchNextPageError ? feed.error.message : undefined}
          loadedCount={items.length}
          onLoadMore={() => void feed.fetchNextPage()}
        />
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
      <QueryResult query={settings} label="Loading settings">
        {(data) => <SettingsForm settings={data} />}
      </QueryResult>
    </Disclosure>
  );
}

export function FeedPage() {
  const navigate = useNavigate();
  const [topic, setTopic] = useState<Topic>('dev');
  const [view, setView] = useState<View>('all');
  const [search, setSearch] = useState('');
  // What the list asks for: the search text once typing pauses, so a word is one request and not one per letter.
  const [query, setQuery] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setQuery(search.trim()), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [search]);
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
          onChange={(event) => setSearch(event.target.value)}
        />
      </div>
      <SegmentedControl<View> label="Show" value={view} onValueChange={setView} options={VIEWS} />
      <Stories topic={topic} view={view} query={query} />
      <Customize />
      <PushControl />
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
