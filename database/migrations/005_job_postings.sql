-- Developer job postings (#16) and the owner's filters. A posting is stored once per source and external id; a posting
-- that is no longer listed (or whose deadline has passed) gets closed_at instead of being deleted.
SET TIME ZONE 'Asia/Seoul';

CREATE TABLE IF NOT EXISTS job_postings (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  source_id TEXT NOT NULL REFERENCES sources (id),
  external_id TEXT NOT NULL,
  url TEXT NOT NULL,
  title TEXT NOT NULL,
  company TEXT NOT NULL,
  location TEXT,
  experience TEXT,
  -- Required years of experience when the source states them; NULL means not stated (or no upper limit for the max).
  experience_min INTEGER,
  experience_max INTEGER,
  deadline DATE,
  posted_at TIMESTAMPTZ,
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_at TIMESTAMPTZ,
  UNIQUE (source_id, external_id)
);

CREATE INDEX IF NOT EXISTS job_postings_open_idx ON job_postings (first_seen_at DESC) WHERE closed_at IS NULL;
CREATE INDEX IF NOT EXISTS job_postings_closed_idx ON job_postings (closed_at DESC) WHERE closed_at IS NOT NULL;

-- One row: the owner's filters. No keywords means nothing is collected.
CREATE TABLE IF NOT EXISTS job_filters (
  id BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id),
  keywords JSONB NOT NULL DEFAULT '[]',
  region TEXT,
  experience_years INTEGER,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO job_filters (id) VALUES (TRUE) ON CONFLICT (id) DO NOTHING;
