# Owner Decision Review

Date: 2026-11-05

This register records the owner's explicit review after the legacy audit. It controls over earlier recommendations and open-decision lists where they conflict.

| Topic | Owner disposition | Implementation consequence |
|---|---|---|
| Brand colors and typography | **APPROVED** — forest `#173F35`, charcoal `#383838`, gold `#B88F52`; Cormorant Garamond + Inter | Recorded in ADR-0001 and `packages/ui/tokens.css`. |
| Geometric lion | **COMMISSION APPROVED; ASSET NOT YET APPROVED** | Commission artwork; owner must approve final vector and usage rules before implementation. No asset invented. |
| Infrastructure stack, auth, ORM, deployment and database-security approach | **OPEN — owner will supply the correct stack** | Do not adopt Auth.js, Drizzle, Neon, Vercel, Prisma, API-only authorization or RLS by assumption. Core platform waits for owner direction. |
| Contract, allowance and commission implementation | **OPEN** | Preserve recovered rules as evidence only. No broad reimbursement, allowance/fee or commission implementation until separate owner/legal approval. |
| Customer-link lifetime/revocation and automated messaging | **OPEN** | No 72-hour/stable-link default and no automated SMS. Legal and owner approval remain required. |
| Engineering validation job and active construction pilot | **OPEN** | Do not select jobs by recency or convenience. Owner will identify the completed validation job and active pilot. |

## Merge gate disposition

The approved brand tokens may merge after normal review. Open items are explicit non-authorizations, not reasons to invent defaults. They must be resolved before their dependent implementation stages, not necessarily before merging this documentation/domain-only audit PR.
