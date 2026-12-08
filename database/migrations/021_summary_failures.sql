-- Failed summary calls (#90): one row per story and Seoul day. The estimated tokens of a call that failed after
-- shared-ai answered count against the daily budget, and a story that failed twice in a day is not tried again that day.
SET TIME ZONE 'Asia/Seoul';

CREATE TABLE IF NOT EXISTS summary_failures (
  story_id BIGINT NOT NULL REFERENCES stories (id) ON DELETE CASCADE,
  failed_on DATE NOT NULL DEFAULT (now() AT TIME ZONE 'Asia/Seoul')::date,
  attempts INTEGER NOT NULL DEFAULT 0,
  tokens INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (story_id, failed_on)
);
