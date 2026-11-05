# Decision Reconciliation

This register prevents historical decisions from silently becoming APEX 3.0 requirements. “Carry forward” means the audit recommends adoption; owner review is still required where noted.

| Topic | Historical decision / conflict | Current evidence | APEX 3.0 resolution |
|---|---|---|---|
| Operational system of record | Early register selected Monday for work management and HubSpot for long-term CRM | ADR-0004 (2026-10-15) explicitly supersedes both for operational records; PostgreSQL owns Lead/Proposal/Job/schedule/procurement state | **Carry forward ADR-0004.** External CRM/PM tools may be bounded adapters only after approval. |
| Accounting authority | QuickBooks Projects/Classes, one company file unless legal/tax structure requires otherwise | ADR-0004 retains QuickBooks; no live integration or verified actuals | **Carry forward as boundary, not connection.** Keep Invoice/Payment references explicitly unverified until synced. |
| Application shape | Legacy consolidated many apps/services and deployment pieces | Destination explicitly requires one modular monolith unless evidence justifies complexity | **Accepted for APEX 3.0.** One Next.js deployable, pure domain package, PostgreSQL later, adapters behind interfaces. |
| Pricing model | “30% GP” conflicted with customer-facing “Cost Plus at 30%” | Foundation proves markup: 30% markup = 23.08% margin | **Carry forward arithmetic and labels.** Never display markup as margin. |
| Fee rate | Hold 30% initially; 35% selectively for complexity/schedule/scope/size | Recorded approval; not a universal software default | **Configurable approved input.** No hidden rate card; exceptions require written approval. |
| Reimbursable cost base | Broad Tier 1 base approved; earlier contract scope was narrower | Register explicitly requires agreement amendment and written cost schedule | **Legal/owner gate remains open.** Software must not assume every category is reimbursable. |
| Allowances | Initially undefined | Approved: fee recalculates on final approved allowance cost both directions | **Carry forward as versioned estimate/change-order rule** after contract review. |
| Commission | Stage 1 estimated GP conflicted with collected-GP base; expanded-base treatment reversed | Resolved 2026-08-05: Stage 1 advance, true-up on collected GP; Tier 1 counts; no clawback | **Reference only until finance stage.** Implement with tests and visible incentive warning, not now. |
| WIP capacity | Original maximum five; model showed three-job knee; later decision advisory at three, approval above | Crew-day inputs remain estimates | **Carry forward advisory/approval rule; recalibrate after two measured pools.** Do not present 19/year as guaranteed. |
| Scheduling | Early PRD made Monday authority | ADR-0004 makes PostgreSQL authoritative; gunite remains operational pivot | **Carry forward gunite-pivoted scheduling in internal system.** No dual-write hidden authority. |
| Pool Service | Four-vertical brand, but service excluded from first implementation | No meaningful Route implementation found | **Defer.** Do not force recurring service into Project phases. |
| Concrete Coatings | Same brand; own board only above volume threshold | Job shape is 1–2 days, not 11-phase pool Project | **Defer separate Job shape.** Keep Business Line on shared identity. |
| Design authority | Older proposal engine computed/calibrated quantities and prices | Current source gives Designer measured-quantity authority and pricing engine estimate authority | **Carry forward separation.** Archive old engine as evidence only. |
| Proposal acceptance | Intake or mail action could be mistaken for contract formation | Current implementation requires exact issued version and confirmed acceptance; idempotent Job/Project creation | **Carry forward invariant.** Email preparation never proves sending; signature adapter must prove version identity. |
| Closeout | Operational records could remain mutable after completion | Current source enforces reconciliation and read-only closed history | **Carry forward.** Add explicit cancellation/reopen policy only through approved ADR. |
| Customer links | Stable vs short-lived links unresolved | Tokenized customer-safe page exists; final HTTPS origin unresolved | **Owner decision required before portal.** Default recommendation: revocable, short-lived, audited links; narrow projection. |
| SMS consent / quiet hours | Explicit unchecked consent; immediate transactional reply vs quiet hours | Register says counsel required | **Legal gate.** No autonomous messaging until approved. |
| Design palette | Legacy Designer/older OS used sage; APEX 2.0 added charcoal/gold; APEX 3.0 direction specifies deep forest green/charcoal/gold | Exact forest-green value and geometric-lion canonical source not found | **Adopt sourced charcoal/gold tokens only.** Owner must select canonical forest green and lion artwork. Do not silently substitute sage. |
| Database security | Early RLS policies appeared protective but were ineffective | Migration 0019 explicitly disabled RLS; API is enforcement point | **Do not inherit blindly.** New threat model must choose enforced API-only or correctly implemented defense-in-depth before customer data. |
| Historical credential | n8n key existed in purged history | `STATUS.md` says rotation still required | **Security action outside this PR.** Do not copy any credential; owner should confirm rotation. |

## New owner approvals required

1. Canonical forest-green token, geometric-lion source files, and typography licenses.
2. Contract definition of reimbursable cost and approval of allowance/fee implementation.
3. Customer-link lifetime/revocation policy and approved automatic message categories.
4. Pilot users/roles, final HTTPS origins, and recovery/acceptance criteria.
5. Whether APEX 3.0 uses API-only authorization initially or invests in working database defense-in-depth before pilot.
6. Which second completed job and which upcoming active job will validate quantities, costs, collections, commissions, and construction gates.
