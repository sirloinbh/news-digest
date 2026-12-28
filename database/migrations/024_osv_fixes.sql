-- The fixed versions of each affected package, from OSV (#136). NULL means they were not read yet, so the dependency
-- check fetches the details of such an id again.
ALTER TABLE osv_vulns ADD COLUMN IF NOT EXISTS fixes jsonb;
