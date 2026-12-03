# Unify the shared-ai settings on AI_SERVICE_*

- The summary job read `SHARED_AI_URL` and `SHARED_AI_SERVICE_TOKEN`; the match run and the save route read `AI_SERVICE_URL` and `AI_SERVICE_TOKEN`. All three now use the `AI_SERVICE_*` pair (lane-2's names, already in use by the other jobs).
- `AI_SERVICE_URL` defaults to `http://shared-ai-api:3111`; without `AI_SERVICE_TOKEN` the summary job, match scores and the save route are off.
- `.env.example` and `compose.yaml` drop the `SHARED_AI_*` entries. User step: if a server `.env` still has `SHARED_AI_SERVICE_TOKEN`, move the value to `AI_SERVICE_TOKEN`.
