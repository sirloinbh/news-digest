-- Match score of a job posting against the owner's skills (#18). The score is 0 to 100 and is recalculated daily for
-- open postings; `notified_at` is set once a push for a high match was delivered.
SET TIME ZONE 'Asia/Seoul';

ALTER TABLE job_postings ADD COLUMN IF NOT EXISTS match_score INTEGER;
ALTER TABLE job_postings ADD COLUMN IF NOT EXISTS match_skills JSONB NOT NULL DEFAULT '[]';
ALTER TABLE job_postings ADD COLUMN IF NOT EXISTS matched_at TIMESTAMPTZ;
ALTER TABLE job_postings ADD COLUMN IF NOT EXISTS notified_at TIMESTAMPTZ;
