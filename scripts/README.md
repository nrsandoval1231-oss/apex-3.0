# Scripts

Reproducible local setup, validation and maintenance scripts. No destructive production scripts without explicit safeguards.

## n8n workflow exports

The seven importable workflow JSON files live in `automation/n8n/`. In n8n, use **Workflows → Import from File**, choose an export, and leave it inactive. Each one currently only prepares a bounded contract object; it makes no external requests and stores no APEX business state. n8n is the orchestrator, while APEX/PostgreSQL owns jobs, idempotency, leases, receipts and approval state.

The APEX endpoint is `POST /api/automation/jobs`. Configure the server with `APEX_AUTOMATION_TENANT_ID` for the one mapped tenant and `APEX_AUTOMATION_HMAC_SECRET` with at least 32 random characters. The secret belongs in the hosting secret store, never a workflow, source control, or execution data. Send the exact UTF-8 request body with `X-APEX-Timestamp` (Unix seconds or milliseconds) and `X-APEX-Signature` (lowercase hex HMAC-SHA256 of `<timestamp>.<exact body>`). Signatures expire after five minutes. The body supports `enqueue` with a UUID `idempotencyKey`, one of the seven defined job kinds and a small object payload; `claim` with a worker ID; and `complete` with job ID, lease token and outcome. Enqueue retries with the same key and payload return the original receipt; reusing a key with different content returns 409. Workers receive a five-minute lease and must present its token to complete. The tenant is resolved only from server configuration, never request fields.

Apply migration `0007_automation_jobs.sql` before enabling this endpoint. `meta_publish` enqueue is rejected and claim excludes publishing jobs. No Meta credentials, provider calls, or publishing authority are included. Any future Meta adapter must use fixed official Graph API surfaces, documented permissions, an APEX approval record, and explicit owner authorization. Do not place provider URLs in job payloads.

Run `node scripts/validate-n8n.mjs` to check the exports remain inactive, credential-free and limited to the bounded two-node preparation shape.
