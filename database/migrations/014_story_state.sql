-- Read and bookmark state of the feed (#6). One owner, so one row per story and no user column.
SET TIME ZONE 'Asia/Seoul';

CREATE TABLE IF NOT EXISTS story_state (
  story_id BIGINT PRIMARY KEY REFERENCES stories (id) ON DELETE CASCADE,
  read_at TIMESTAMPTZ,
  bookmarked_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS story_state_bookmarked_idx ON story_state (bookmarked_at DESC)
  WHERE bookmarked_at IS NOT NULL;
