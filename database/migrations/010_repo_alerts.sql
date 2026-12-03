-- Open security alerts of my repos (#24): Dependabot, code scanning, secret scanning and issues labelled type/security.
-- Only counts, titles and locations are stored, never a secret value. An alert that is gone from a fresh read is
-- resolved, not deleted. `alert_trend` keeps one row per day and severity for the trend chart.
SET TIME ZONE 'Asia/Seoul';

CREATE TABLE IF NOT EXISTS repo_alerts (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  repo TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('dependabot', 'code-scanning', 'secret-scanning', 'issue')),
  number INTEGER NOT NULL,
  severity TEXT NOT NULL DEFAULT 'unknown' CHECK (severity IN ('critical', 'high', 'medium', 'low', 'unknown')),
  title TEXT NOT NULL,
  location TEXT,
  url TEXT NOT NULL,
  fix_url TEXT,
  created_at TIMESTAMPTZ NOT NULL,
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at TIMESTAMPTZ,
  UNIQUE (repo, kind, number)
);
CREATE INDEX IF NOT EXISTS repo_alerts_open_idx ON repo_alerts (repo) WHERE resolved_at IS NULL;

CREATE TABLE IF NOT EXISTS alert_trend (
  day DATE NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('critical', 'high', 'medium', 'low', 'unknown')),
  open_count INTEGER NOT NULL,
  PRIMARY KEY (day, severity)
);
