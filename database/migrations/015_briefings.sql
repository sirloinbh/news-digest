-- The morning briefing (#7): one row per day holding the top stories of each topic as they were when it was made.
SET TIME ZONE 'Asia/Seoul';

CREATE TABLE IF NOT EXISTS briefings (
  day DATE PRIMARY KEY,
  -- { dev: [...], security: [...], economy: [...] }: title, link, summary and source names, at most 3 a topic.
  topics JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- Set when the push for this briefing was delivered; empty while there is no push channel or a delivery failed.
  notified_at TIMESTAMPTZ
);
