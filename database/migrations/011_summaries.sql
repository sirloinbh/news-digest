-- Korean summaries and tags of top stories, made through shared-ai (#5). One row per story and per link.
SET TIME ZONE 'Asia/Seoul';

CREATE TABLE IF NOT EXISTS story_summaries (
  story_id BIGINT PRIMARY KEY REFERENCES stories (id) ON DELETE CASCADE,
  -- The normalized link (collect/url.ts urlKey): the same link is never summarized twice, even if its story is rebuilt.
  url_key TEXT NOT NULL UNIQUE,
  summary_ko TEXT NOT NULL,
  tags JSONB NOT NULL DEFAULT '[]',
  model TEXT NOT NULL,
  -- Estimated tokens (characters / 3) sent and received, counted against the daily budget.
  tokens INTEGER NOT NULL,
  summarized_on DATE NOT NULL DEFAULT (now() AT TIME ZONE 'Asia/Seoul')::date,
  summarized_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS story_summaries_day_idx ON story_summaries (summarized_on);
