# Correct the deploy runbook and the input schema rule (#148)

`docs/deployment.md` used `scripts/deploy.ps1` and an `infrastructure/` folder, which this repo does not have, so its rollback instruction could not work.

- Section 3: deploy and rollback with `server-ssh` and `deploy/remote-deploy.sh`.
- Sections 1, 2 and 6: point to `sirloinbh/shared-aws-infrastructure`, which owns the server.
- Section 7: `terraform destroy` would delete the server of every app; it now says how to take down only this one.
- Values: the SSH key and AWS profile of the shared server, and `deploy/bootstrap-env.sh` as the origin of the first `.env` values.
- Links to central documents were relative paths that do not exist here (also in `docs/backup-restore.md`); they are full URLs now.
- `AGENTS.project.md`: input schemas live next to their routes; `shared/contract.ts` is not adopted.

Checked with `scripts/check-doc-links.mjs` of project-standards.
