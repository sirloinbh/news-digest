-- The feed reads only the stories of the last days (#119); this is the time it compares.
SET TIME ZONE 'Asia/Seoul';

CREATE INDEX IF NOT EXISTS stories_day_idx ON stories ((COALESCE(published_at, first_seen_at)));
