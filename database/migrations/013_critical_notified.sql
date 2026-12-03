-- A critical or known-exploited finding is pushed once (#25): the time it was delivered. A finding whose push could not
-- be sent stays NULL and is tried again on the next run.
SET TIME ZONE 'Asia/Seoul';

ALTER TABLE dependency_findings ADD COLUMN IF NOT EXISTS notified_at TIMESTAMPTZ;
ALTER TABLE repo_alerts ADD COLUMN IF NOT EXISTS notified_at TIMESTAMPTZ;
