# 149: name the user in shared-ai service calls

| File                                                                            | Change                                         |
| ------------------------------------------------------------------------------- | ---------------------------------------------- |
| `backend/src/ai/shared-ai.ts`, `economy/holdings.ts`, `jobs-postings/career.ts` | Scheduled jobs send `actingUser: 'system'`     |
| `backend/src/jobs-postings/save.ts`, `routes.ts`                                | Saving a posting sends the signed-in user's ID |

- shared-ai refuses (403) a user ID other than its owner while it is owner-only, so no separate owner check is added to the save route; the refusal answers 502, as other shared-ai refusals do.
- With the sign-in off (local development) the save call carries no `actingUser`.
- Tests: the four client tests check the field; `jobs-save.test.ts` checks that the route passes the signed-in user.
