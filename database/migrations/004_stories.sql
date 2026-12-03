-- Stories group the same article seen from different sources, and carry the hotness score (#4).
SET TIME ZONE 'Asia/Seoul';

CREATE TABLE IF NOT EXISTS stories (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  title TEXT NOT NULL,
  url TEXT NOT NULL,
  hot_score DOUBLE PRECISION NOT NULL DEFAULT 0,
  source_count INTEGER NOT NULL DEFAULT 1,
  published_at TIMESTAMPTZ,
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE articles ADD COLUMN IF NOT EXISTS story_id BIGINT REFERENCES stories (id);

CREATE INDEX IF NOT EXISTS stories_hot_idx ON stories (hot_score DESC);
CREATE INDEX IF NOT EXISTS articles_story_idx ON articles (story_id);
