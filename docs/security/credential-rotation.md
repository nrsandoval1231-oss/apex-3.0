# Historical n8n Credential Rotation Gate

Status: **UNCONFIRMED — external owner/security action required**. The historical key was not accessed, copied or stored in APEX 3.0. This repository cannot prove rotation from source inspection alone.

## Required rotation procedure

An n8n owner/security administrator must perform these steps in the authoritative n8n environment and secret manager:

1. Revoke the historical exposed API key immediately. History purging is not revocation.
2. Issue a replacement with the minimum required permissions and an appropriate expiry/ownership record.
3. Store the replacement only in the approved runtime secret manager; never in Git, workflow exports, tickets, chat, fixtures or `.env` files.
4. Update affected non-production integrations first and verify authorized lead-intake behavior with synthetic data.
5. Verify the historical key is rejected by the service and review its recent usage for unexpected activity.
6. Update remaining environments through the normal approved change process. Do not use APEX 3.0 or this audit PR as a deployment channel.
7. Record non-sensitive completion evidence: rotator, UTC timestamp, affected environment, old-key fingerprint/last four only if needed, replacement secret-manager reference, rejection test and usage-review result. Never record either full key.

## Acceptance evidence for PR #2

- [ ] Historical key revoked in n8n.
- [ ] Historical key rejection verified.
- [ ] Replacement stored only in the approved secret manager with least privilege.
- [ ] Synthetic non-production integration check passed.
- [ ] Historical usage reviewed and anomalies escalated if found.
- [ ] Non-sensitive completion evidence attached by the owner/security administrator.

Until every box has evidence, the rotation gate remains open. No production change is authorized by this document.
