-- The owner's stack keywords and muted keywords for the feed (#13). One row; the stack starts with docs/stack.md.
SET TIME ZONE 'Asia/Seoul';

CREATE TABLE IF NOT EXISTS feed_settings (
  id BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id),
  stack JSONB NOT NULL DEFAULT '["typescript","react","node","node.js","postgres","postgresql","express","vite","tailwind"]',
  muted JSONB NOT NULL DEFAULT '[]',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO feed_settings (id) VALUES (TRUE) ON CONFLICT (id) DO NOTHING;
