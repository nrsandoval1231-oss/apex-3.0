# Historical n8n Credential Rotation Gate

Status: **ROTATION CONFIRMED BY OWNER on 2026-11-05**. The owner stated that the historical n8n credential was rotated. No credential was accessed, copied, stored or requested by APEX 3.0.

This records the owner confirmation required by the audit merge gate. It is not an independent service log or technical verification claim.

## Rotation record

- [x] Owner confirmed rotation of the historical n8n credential.
- [x] No old or replacement credential was added to this repository.
- [ ] Independent old-key rejection test evidence was not inspected in this audit.
- [ ] Independent historical usage-review evidence was not inspected in this audit.

The two unchecked items are optional defense-in-depth follow-up, not statements that rotation failed. Any unexpected usage should be handled through the owner's security incident process.

## Operational handling requirements

- Keep the replacement only in the approved runtime secret manager with least privilege.
- Never store credentials in Git, workflow exports, tickets, chat, fixtures or committed `.env` files.
- Verify integrations with synthetic non-production data through the normal approved change process.
- Do not use APEX 3.0 or this audit PR as a deployment channel.

The PR-specific owner-confirmation gate is satisfied. Production integration and deployment remain outside this audit's scope.
