-- The written morning brief (#199): one row per day, made through shared-ai from the day's top stories.
SET TIME ZONE 'Asia/Seoul';

CREATE TABLE IF NOT EXISTS morning_briefs (
  day DATE PRIMARY KEY,
  -- Markdown in Korean. Its links are the links of the stories below, never links that the AI wrote.
  body TEXT NOT NULL,
  -- The stories it was written from, so the next brief leaves them out. No foreign key: a story is deleted after 90 days.
  story_ids BIGINT[] NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
