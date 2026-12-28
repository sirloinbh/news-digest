-- The alert lists of a repo that the GitHub token could not read, so they are not shown as having no alerts (#137).
-- Rewritten by each run for the repos that answered.
CREATE TABLE IF NOT EXISTS alert_unreadable (
  repo text NOT NULL,
  kind text NOT NULL,
  PRIMARY KEY (repo, kind)
);
