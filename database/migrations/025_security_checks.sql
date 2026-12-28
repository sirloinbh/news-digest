-- When each security check last saved its results, and the repos that run could not read (#138). No row means the check
-- has never run, so the screen does not show an empty list as all clear.
CREATE TABLE IF NOT EXISTS security_checks (
  name text PRIMARY KEY CHECK (name IN ('alerts', 'dependencies')),
  succeeded_at timestamptz NOT NULL DEFAULT now(),
  unread_repos jsonb NOT NULL DEFAULT '[]'
);
