# Put my repos above the general advisories (#143)

The Security page listed up to 200 public advisories before the vulnerable packages of my own repos, so on a phone those sat below a very long list.

- `frontend/src/pages/security/security-page.tsx`: My repos follows directly after Alerts in my repos. The advisories show 20 rows, and "Show more" adds 20 at a time. Changing the severity starts at the first 20 again.
- Tabs were not used: everything stays on one page and can be found with the browser search.

Tests: `frontend/src/pages/security/security-page.test.tsx`, `e2e/phone-screens-data.spec.ts`.
