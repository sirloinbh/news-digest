-- One article per source and link (#113): a second source that carries the same link gets its own row, so the story
-- grouping sees every source and one source's points never overwrite another's. No row changes; the rule only loosens.
SET TIME ZONE 'Asia/Seoul';

ALTER TABLE articles DROP CONSTRAINT IF EXISTS articles_url_key_key;
CREATE UNIQUE INDEX IF NOT EXISTS articles_source_url_key ON articles (source_id, url_key);
-- The regrouping looks up the other sources' rows of a link (collect/stories.ts).
CREATE INDEX IF NOT EXISTS articles_url_key_idx ON articles (url_key);
