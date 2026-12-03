-- Stack tags on a job posting (#17): the monthly Hacker News hiring thread has no structured fields, so the stack is
-- read from the comment text.
SET TIME ZONE 'Asia/Seoul';

ALTER TABLE job_postings ADD COLUMN IF NOT EXISTS tags JSONB NOT NULL DEFAULT '[]';
