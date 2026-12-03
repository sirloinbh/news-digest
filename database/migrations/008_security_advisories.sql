-- Security advisories (#21): GitHub advisories for npm and the CISA known-exploited list. Stored once per source and
-- advisory id; `packages` holds the affected packages for the dependency matching (#22). Severity is one scale
-- (critical, high, medium, low, unknown) for every source.
SET TIME ZONE 'Asia/Seoul';

CREATE TABLE IF NOT EXISTS security_advisories (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  source_id TEXT NOT NULL REFERENCES sources (id),
  advisory_id TEXT NOT NULL,
  cve_id TEXT,
  title TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('critical', 'high', 'medium', 'low', 'unknown')),
  cvss NUMERIC(3, 1),
  url TEXT NOT NULL,
  published_at TIMESTAMPTZ,
  packages JSONB NOT NULL DEFAULT '[]',
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (source_id, advisory_id)
);

CREATE INDEX IF NOT EXISTS security_advisories_published_idx ON security_advisories (published_at DESC NULLS LAST);
CREATE INDEX IF NOT EXISTS security_advisories_cve_idx ON security_advisories (cve_id) WHERE cve_id IS NOT NULL;
