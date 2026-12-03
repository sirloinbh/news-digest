-- The securities I hold in mock-trading (#31), refreshed from shared-ai's read-only holdings tool. A story that names
-- one gets a "Held" badge and ranks higher on the Economy tab.
SET TIME ZONE 'Asia/Seoul';

CREATE TABLE IF NOT EXISTS held_securities (
  symbol TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
