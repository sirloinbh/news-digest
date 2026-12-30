-- Study notes from long technical articles (#198): five a week, made through shared-ai. The article text is never stored.
SET TIME ZONE 'Asia/Seoul';

CREATE TABLE IF NOT EXISTS deep_reads (
  -- One row per article, so the same article never gets notes twice.
  url TEXT PRIMARY KEY,
  -- The Monday of the Seoul week the notes were made in.
  week DATE NOT NULL,
  title TEXT NOT NULL,
  author TEXT,
  reading_minutes INTEGER NOT NULL,
  -- Markdown in Korean, without links.
  notes TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS deep_reads_week_idx ON deep_reads (week DESC, created_at);
