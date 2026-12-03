-- A posting saved to the application pipeline of dev-career-portfolio (#19): the id of the application it became.
SET TIME ZONE 'Asia/Seoul';

ALTER TABLE job_postings ADD COLUMN IF NOT EXISTS saved_application_id INTEGER;
ALTER TABLE job_postings ADD COLUMN IF NOT EXISTS saved_at TIMESTAMPTZ;
