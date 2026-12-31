// The adapter interface (#3). Every source returns normalized items; the store, the schedule and the retry rules
// are shared. Official APIs and RSS only (docs/sources.md): an adapter is added only after its row there says Use.

/** One normalized item. Titles, links and short snippets only: never a full body (AGENTS.project.md). */
export type Item = {
  url: string;
  title: string;
  author: string | null;
  publishedAt: Date | null;
  score: number | null;
  comments: number | null;
  tags: string[];
};

/** What the last fetch of this source learned, sent back so the server can answer 304. */
export type Conditional = { etag: string | null; lastModified: string | null };

export type HttpResponse = {
  status: number;
  body: string;
  etag: string | null;
  lastModified: string | null;
};

/** `get` is the only network access an adapter has, so tests replace it with a fixture. */
export type Http = {
  /** `headers` are added to the request (an API token); they are never part of an error or a log. */
  get(
    url: string,
    conditional?: Conditional,
    headers?: Record<string, string>,
  ): Promise<HttpResponse>;
};

type FetchResult =
  | { notModified: true }
  | {
      notModified: false;
      items: Item[];
      /** Malformed entries that were left out (read-each.ts). */
      skipped?: number;
      etag: string | null;
      lastModified: string | null;
    };

export type Adapter = {
  /** Lowercase kebab-case; the row id in `sources` and the queue name suffix. */
  id: string;
  name: string;
  /** Cron in Asia/Seoul. Each source has its own interval (AGENTS.project.md). */
  cron: string;
  /** Articles of this source are deleted after this many days (a source whose terms limit storage). */
  retentionDays?: number;
  /** The same link can be news again (a repository that rises once more), so a later sighting may renew its article. */
  recurring?: boolean;
  fetch(http: Http, conditional: Conditional): Promise<FetchResult>;
};
