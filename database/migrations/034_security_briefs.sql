-- The private security brief (#200): what to upgrade first in my repos, made through shared-ai. Shown only behind the
-- sign-in, on the Security page.
SET TIME ZONE 'Asia/Seoul';

CREATE TABLE IF NOT EXISTS security_briefs (
  day DATE PRIMARY KEY,
  -- Markdown in Korean, without links.
  body TEXT NOT NULL,
  -- SHA-256 of the findings it was written from: the same findings the next day make no new brief.
  digest TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
