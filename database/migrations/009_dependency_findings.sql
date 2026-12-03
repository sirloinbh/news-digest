-- Which installed npm packages of my repos have a known vulnerability (#22). The lockfile of each repo is read from
-- GitHub and every package version is checked against OSV.dev once a day. A finding that no longer shows up in a
-- fresh read of the repo's lockfile is resolved, not deleted.
SET TIME ZONE 'Asia/Seoul';

CREATE TABLE IF NOT EXISTS dependency_findings (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  repo TEXT NOT NULL,
  package TEXT NOT NULL,
  version TEXT NOT NULL,
  dev BOOLEAN NOT NULL DEFAULT FALSE,
  osv_id TEXT NOT NULL,
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at TIMESTAMPTZ,
  UNIQUE (repo, package, version, osv_id)
);

CREATE INDEX IF NOT EXISTS dependency_findings_open_idx ON dependency_findings (repo) WHERE resolved_at IS NULL;
CREATE INDEX IF NOT EXISTS dependency_findings_osv_idx ON dependency_findings (osv_id);

-- What OSV says about a vulnerability id, fetched once. `cve_id` and `aliases` link it to the advisories table.
CREATE TABLE IF NOT EXISTS osv_vulns (
  osv_id TEXT PRIMARY KEY,
  summary TEXT NOT NULL DEFAULT '',
  severity TEXT NOT NULL DEFAULT 'unknown' CHECK (severity IN ('critical', 'high', 'medium', 'low', 'unknown')),
  cve_id TEXT,
  aliases JSONB NOT NULL DEFAULT '[]',
  fetched_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
