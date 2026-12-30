-- Summary calls per Seoul day (#199): the job makes at most 20 a day, next to the budget in estimated tokens.
ALTER TABLE summary_usage ADD COLUMN IF NOT EXISTS calls INTEGER NOT NULL DEFAULT 0;
