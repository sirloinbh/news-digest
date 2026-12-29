-- Estimated summary tokens spent per Seoul day (#115). The daily budget is counted here and not from story_summaries and
-- summary_failures, whose rows go away with their story when two stories merge.
SET TIME ZONE 'Asia/Seoul';

CREATE TABLE IF NOT EXISTS summary_usage (
  day DATE PRIMARY KEY,
  tokens INTEGER NOT NULL DEFAULT 0
);

-- The days spent so far. A day that already has a row keeps it, so running this again changes nothing.
INSERT INTO summary_usage (day, tokens)
SELECT day, SUM(tokens)::int
  FROM (SELECT summarized_on AS day, tokens FROM story_summaries
        UNION ALL
        SELECT failed_on, tokens FROM summary_failures) spent
 GROUP BY day
ON CONFLICT (day) DO NOTHING;
