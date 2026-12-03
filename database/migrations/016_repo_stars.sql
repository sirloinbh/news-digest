-- Daily star counts of the repositories the rising list has seen (#12), so the weekly gain can be computed.
SET TIME ZONE 'Asia/Seoul';

CREATE TABLE IF NOT EXISTS repo_stars (
  full_name TEXT NOT NULL,
  day DATE NOT NULL DEFAULT (now() AT TIME ZONE 'Asia/Seoul')::date,
  stars INTEGER NOT NULL,
  PRIMARY KEY (full_name, day)
);
