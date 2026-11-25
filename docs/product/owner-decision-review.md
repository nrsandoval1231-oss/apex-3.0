# Owner Decision Review

Date: 2026-11-05 (status column updated 2026-11-25)

This register records the owner's explicit review after the legacy audit. It controls over earlier recommendations and open-decision lists where they conflict. Later owner decisions supersede rows as noted; the current product position is consolidated in `docs/product/APEX-3.0-MASTER-BLUEPRINT.md`, section 17.

| Topic | Owner disposition | Implementation consequence | Current status |
|---|---|---|---|
| Brand colors and typography | **APPROVED** — forest `#173F35`, charcoal `#383838`, gold `#B88F52`; Cormorant Garamond + Inter | Recorded in ADR-0001 and `packages/ui/tokens.css`. | **SUPERSEDED** 2026-11-06 by the owner-supplied brand kit in ADR-0001: charcoal `#2B2B2B`, Designer Pools blue `#078CCC`, Concrete Coating gold `#B58C50`, Design & Renovation aqua `#A6D0D0`; Montserrat + Open Sans. |
| Geometric lion | **COMMISSION APPROVED; ASSET NOT YET APPROVED** | Commission artwork; owner must approve final vector and usage rules before implementation. No asset invented. | **RESOLVED** by ADR-0001: use the lion and division lockup from the supplied brand kit. A vector division asset for large-format print remains open. |
| Infrastructure stack, auth, ORM, deployment and database-security approach | **OPEN — owner will supply the correct stack** | Do not adopt Auth.js, Drizzle, Neon, Vercel, Prisma, API-only authorization or RLS by assumption. Core platform waits for owner direction. | **DECIDED** 2026-11-05: owner-locked stack in `AGENTS.md` (Better Auth, PostgreSQL with Drizzle, Cloudflare Workers via OpenNext, Hyperdrive, R2, deny-by-default server-side authorization). Whether database defense-in-depth is needed for the first pilot remains open. |
| Contract, allowance and commission implementation | **OPEN** | Preserve recovered rules as evidence only. No broad reimbursement, allowance/fee or commission implementation until separate owner/legal approval. | Open. |
| Customer-link lifetime/revocation and automated messaging | **OPEN** | No 72-hour/stable-link default and no automated SMS. Legal and owner approval remain required. | Open. Proposal review links are currently expiring and revocable with a 30-day cap; that implementation default still needs owner and legal approval. No automated messaging exists. |
| Engineering validation job and active construction pilot | **OPEN** | Do not select jobs by recency or convenience. Owner will identify the completed validation job and active pilot. | Open. |

## Merge gate disposition

The approved brand tokens may merge after normal review. Open items are explicit non-authorizations, not reasons to invent defaults. They must be resolved before their dependent implementation stages, not necessarily before merging this documentation/domain-only audit PR.
