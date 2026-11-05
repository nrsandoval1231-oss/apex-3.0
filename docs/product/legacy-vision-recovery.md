# Legacy Vision Recovery

## Evidence labels

- **Approved:** recorded owner/Travis decision or current ADR, with provenance and later supersessions noted.
- **Implemented:** behavior visible in source and tests; not a claim of production acceptance.
- **Proposed:** PRD concept, historical assumption, or deferred idea.
- **APEX 3.0 recommendation:** this audit's recommendation, requiring normal owner review before build.

## Recovered product thesis

**Implemented and documented:** one durable identity from pre-contract opportunity through design, ordering, proposal, construction, closeout, and read-only history. The strongest statement is `apex-operating-system/README.md`: “Capture once, calculate once, approve once, and carry the same identifiers and evidence from the first click through reconciliation.”

**APEX 3.0 recommendation:** preserve this thesis, but make Customer and Property first-class identities rather than leaving customer/address data inside lead payloads. Keep one deployable application and explicit authority boundaries.

## End-to-end lifecycle

1. **Acquire and consent.** Website captures vertical, source/campaign attribution, contact details, location, and explicit consent. Intake is idempotent and does not fabricate delivery or a construction job.
2. **Qualify and follow up.** A Lead/opportunity owns stage and next action. Sales owns discovery/presentation; the estimator owns the technical estimate; exceptions require owner approval.
3. **Design and measure.** Designer owns geometry and measured quantities. A design revision produces a calculation ledger, blockers, and an ordering-focused takeoff.
4. **Estimate and price.** Every measured line receives an approved estimate; every direct line has a real quote or explicit not-applicable decision. Missing inputs block issue.
5. **Propose and accept.** Drafts are optimistically versioned; issued versions are immutable. Acceptance applies to the exact issued version and idempotently creates one Job and Project.
6. **Build and substantiate.** Phases, gates, inspections, evidence, schedule, procurement, customer updates, and draws share the same identity. Daily work prioritizes blockers, crew/gunite constraints, and lag expiry—not vanity dashboards.
7. **Close and reconcile.** Completion/close require evidence and reconciliation. Closed records are read-only and artifacts remain available.
8. **Account and learn.** QuickBooks is the accounting authority in the current ADR. Actual costs, collections, commissions, and profitability remain unknown until authoritative data exists.
9. **Warranty and lifetime relationship.** Present in the destination vision but not substantially implemented in legacy. Rebuild later from approved service/warranty requirements.

## Business rules worth preserving

### Commercial

- **Approved:** the disclosed 30% cost-plus charge is markup, equivalent to 23.08% gross margin, not a 30% margin.
- **Approved:** estimator owns estimates; sales owns discovery/presentation; fee deviations need written approval.
- **Approved with legal gate:** broad direct-cost reimbursement was selected, but the agreement must be amended and a cost schedule attached before relying on it.
- **Approved:** allowances recalculate the fee against final approved cost in both directions; customer upgrades/approved changes carry the same fee unless excluded.
- **Approved:** commission is based on collected GP. Stage 1 is an advance trued up at reconciliation; expanded Tier 1 reimbursement counts toward commission GP. This deliberately accepts a cost-inflation incentive and should remain visible as a business risk.
- **Implemented:** integer cents, basis-point fee rates, no hidden pricing library, no automatic issue with unresolved scope.

### Design and engineering

- **Implemented:** piecewise-linear depth profiles; trapezoidal section integration; slope-length floor area; step/bench displacement; inset-spa deduction; separate bank/loose/compacted excavation states; per-layer swell; explicit waste; calculation ledgers with formula, inputs, units, and notes.
- **Implemented:** Designer is quantity authority. Pricing and operations do not recompute geometry.
- **Limitation:** the model is primarily rectangular and assumption-heavy. Spa benches, shared dam-wall finish deductions, structural details, soil factors, code interpretations, and non-rectangular geometry need explicit handling.
- **Validation gap:** the archived engine reproduces its calibration job, which is partly circular. A second unseen completed job with actual quantities and money is required before coefficients are trusted.

### Construction

- **Approved:** plan around 19 completed pools/year, design capacity for 24–30, WIP advisory at three and approval above three. The model is based on estimated crew-days and must be recalibrated with two real pools.
- **Approved:** gunite is the scheduling pivot; book roughly 3–4 weeks ahead and 6+ near freeze season. Never promise winter dates from a fixed calendar.
- **Implemented:** 11-phase model, nine active gate definitions, inspections, evidence, 10/30/30/20/10 draw schedule, task/calendar persistence, closeout controls.
- **Proposed/limited:** procurement is a four-material pilot, not purchasing, inventory, accounting commitments, split orders, or vendor automation.

## Capability dispositions

| Capability | Preserve | Redesign / exclude for now |
|---|---|---|
| Executive intelligence | Today-style blockers, owner decisions, operational truth | Defer generic BI and predictive claims until real data exists |
| Lead/CRM | Consent, attribution, canonical Lead, next action, stage | Do not resurrect Monday/HubSpot as hidden operational authorities |
| Customer history | Durable identity and event history | Normalize Customer, Property, Communication; avoid payload-only identity |
| Design | Quantity authority, calculation ledger, independent math | Rebuild UI/engine boundaries; no wholesale Tauri/Vite inheritance |
| Estimating | Fail-closed manual approvals, integer money, immutable revisions | Do not import private rates or one-job coefficients as truth |
| Proposal/contract | Exact-version acceptance, idempotent project creation | Add native Contract entity/e-sign adapter only when requirements are approved |
| Construction | Gate/evidence/schedule/closeout invariants | Rebuild persistence/UI in modular monolith; do not copy 40 migrations |
| Vendors/procurement | Source-pinned quantities and receipt history | Defer external ordering, inventory, broad vendor portal |
| Finance | Explicit unknowns, draw eligibility, accounting boundary | No live QuickBooks/payments in this phase; no inferred paid/profit state |
| Customer portal | Narrow safe projections and protected evidence | Decide stable vs short-lived links; do not expose internal financial/vendor fields |
| Warranty/service | Preserve lifecycle destination | Explicitly deferred; service route optimization and recurring billing out of initial scope |
| AI/automation | Human-approved drafting and anomaly detection later | No agent framework, autonomous financial/customer action, or speculative module now |
| Administration | Role boundaries, integration mapping, audit | Permissions matrix and approval workflows must precede live mutations |

## What was missing or not proven

- Native normalized Customer, Property, Communication, Contract, Vendor, Invoice, Payment, and Warranty entities across the whole lifecycle.
- Real e-signature, live accounting, collections, payments, verified invoices, and authoritative profitability.
- Second-job engineering validation, measured crew-day calibration, broad non-rectangular design support, and complete equipment-selection engineering.
- Production/staging acceptance, managed recovery proof, final customer-link policy, and live provider acceptance.
- Canonical APEX 3.0 forest-green value, geometric-lion source asset, and a single reconciled design-token document.

The capability-level implementation/recommendation matrix is in `capability-matrix.md`; conflicting historical decisions are reconciled in `decision-reconciliation.md`.
