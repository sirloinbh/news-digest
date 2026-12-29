-- The owner's keywords that found a posting (#133): only a search for one of them can tell that the posting is gone.
-- Empty for a source that is read without keywords (the Hacker News hiring thread).
SET TIME ZONE 'Asia/Seoul';

ALTER TABLE job_postings ADD COLUMN IF NOT EXISTS found_by JSONB NOT NULL DEFAULT '[]';
