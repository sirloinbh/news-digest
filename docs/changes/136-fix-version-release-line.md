# #136 Pick the fix version for the installed release line

- `backend/src/security-alerts/fix-version.ts`: the draft names the lowest fixed version above the installed one, compared as semantic versions. When none is above, it lists every fixed version.
- `getVuln` reads the fixed versions of the npm ranges from OSV; `database/migrations/024_osv_fixes.sql` adds `osv_vulns.fixes` (a new column, no existing value changes). The stored GitHub advisory is used only when OSV names no fix for the package.
- Ids stored before this have no fixed versions yet; the dependency check fetches them again, 60 a run.
- Tests: two release lines, 10.x against 9.x, pre-releases, an advisory only in OSV, and the OSV reader.
