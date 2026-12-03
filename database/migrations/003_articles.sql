-- Source and article tables for the collection core (#3). Every fetched item is stored once by its normalized URL.
SET TIME ZONE 'Asia/Seoul';

CREATE TABLE IF NOT EXISTS sources (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  etag TEXT,
  last_modified TEXT,
  last_fetched_at TIMESTAMPTZ,
  last_item_count INTEGER,
  last_error TEXT,
  last_error_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS articles (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  source_id TEXT NOT NULL REFERENCES sources (id),
  url TEXT NOT NULL,
  -- Host, path and query without the scheme, tracking parameters or fragment (collect/url.ts).
  url_key TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  author TEXT,
  published_at TIMESTAMPTZ,
  score INTEGER,
  comments INTEGER,
  tags JSONB NOT NULL DEFAULT '[]',
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS articles_source_idx ON articles (source_id, published_at DESC);
CREATE INDEX IF NOT EXISTS articles_published_idx ON articles (published_at DESC);
