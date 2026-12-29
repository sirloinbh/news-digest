# Pass the Saramin and Work24 keys to the API container (#130)

The job collectors read `SARAMIN_ACCESS_KEY` and `WORK24_AUTH_KEY`, but neither name was in `compose.yaml` or `.env.example`. After storing the keys, both collectors would have skipped forever.

- `compose.yaml`: both names in the API environment, empty by default.
- `.env.example`: both names, read from SSM on each deploy.
- `backend/test/jobs-postings.test.ts`: fails when a posting source's key is missing from either file or has no SSM path.

User step (#15): store the keys at `/sirloinbh/news-digest/saramin-access-key` and `/sirloinbh/news-digest/work24-auth-key`.
