# APEX 3.0 Master Blueprint

Status: Recovered baseline for owner review  
Authority: This is the definitive planning reference for APEX 3.0. Labels distinguish recovered approvals, implemented legacy behavior, and recommendations. It does not authorize production integrations or every capability listed.  
Evidence: `docs/audits/legacy-repository-inventory.md`, `technical-findings.md`, and the decision reconciliation.

## 1. Product vision and business objectives

APEX 3.0 is one operating system for Apex Designer Pools, from first inquiry through design, sale, construction, financial reconciliation, warranty, and referral. It preserves the recovered thesis:

> Capture once, calculate once, approve once, and carry the same identifiers and evidence from first click through reconciliation.

Objectives:

1. One Customer/Property/Project identity and one operational truth.
2. Shorter lead response, estimate turnaround, and construction cycle time without hiding staffing constraints.
3. Quantity-backed estimates, exact-version approvals, and auditable financial transitions.
4. Daily visibility into blockers, crew/gunite constraints, aging work, and decisions—not decorative metrics.
5. Clean, evolvable architecture with one deployable application and replaceable external adapters.
6. Truthful unknowns: no fabricated sends, signatures, prices, payments, profit, code compliance, or AI certainty.

## 2. Confirmed product requirements

Recovered invariants carried forward:

- Intake creates a Lead/Opportunity, never a construction Project.
- Consent and attribution are retained; communication delivery is recorded only when confirmed.
- Sales owns discovery/presentation; estimator owns the estimate; exceptions require written approval.
- Designer owns measured quantities; estimating owns prices; operational PostgreSQL owns workflow state; accounting remains external authority until an approved adapter proves otherwise.
- Every quantity has code, value, unit, source revision, and calculation provenance.
- Every price has an approved amount and basis or an explicit not-applicable decision. Missing inputs block issue.
- Money uses integer cents; fee rates use integer basis points. Markup and margin are labeled correctly.
- Draft proposals use optimistic revisions. Issued versions are immutable and pin quantity/pricing evidence.
- Confirmed acceptance of the exact issued version idempotently creates one Job and Project.
- Construction gates/evidence/inspections share the same Project identity. Financial eligibility is not proof of invoice/payment.
- Closeout requires reconciliation; closed records are read-only and retained evidence remains accessible to authorized users.
- Server-side role and object authorization applies to every read/mutation; financial and approval events are auditable.

APEX 3.0 additions recommended here: normalized Customer, Property, Communication, Contract, Vendor, Invoice, Payment, and Warranty entities; one Next.js modular monolith; executable CI from the foundation.

## 3. Business capability map

| Domain | Initial requirement | Later expansion |
|---|---|---|
| Executive | Today: overdue, blocked, unassigned, approvals, stale/failed lanes | Cross-domain analytics after sufficient real data |
| Intake/CRM | Source, consent, qualification, stage, owner, next action | Campaign ROI, attribution analytics, external CRM adapter |
| Customer | Customer, Property, contacts, consent, timeline | Household/commercial relationships, preferences, referrals |
| Design | Design/revision interface and quantity contract | Advanced plan/section, catalog, equipment selection, visualization |
| Estimating | Manual approved lines, allowances, fee, blockers, revision | Calibrated rate library, change orders, cost benchmarking |
| Proposal/Contract | Immutable versions, issue, acceptance evidence | Native e-sign, templates, clause library |
| Construction | Project, milestone/gate, evidence, schedule, closeout | Full 11 phases, crew/gunite optimization, procurement |
| Vendor | Vendor identity and source-pinned procurement later | Quotes, POs, receipts, vendor coordination |
| Finance | Billing milestone and unverified external reference | QuickBooks invoices/payments/costs, reconciliation, commissions |
| Customer portal | Narrow safe progress projection | Messaging, selections, approvals, documents |
| Warranty/Service | Deferred entity and lifecycle plan | Warranty cases, work orders, service visits, recurring routes |
| Intelligence | Deterministic alerts and complete audit provenance | Human-approved copilots, forecasting, anomaly detection |
| Administration | Users, roles, permissions, integration mappings, audit | Feature flags, templates, retention policies |

## 4. End-to-end customer/project lifecycle

`Lead → Opportunity → Customer + Property → DesignRevision → Estimate → ProposalVersion → ContractAcceptance → Job + Project → Phase/Gate/Evidence → BillingMilestone → Reconciliation → ClosedHistory → Warranty/Referral`

Rules:

- Customer and Property may be resolved/created during qualification; duplicates require explicit merge governance.
- Design and Estimate revisions remain pre-contract until acceptance. Changes after acceptance use ChangeOrder, never mutation of issued evidence.
- Job represents the contracted unit of work; Project represents execution. They are linked but conceptually distinct.
- A BillingMilestone records eligibility and external references. Invoice/payment truth remains unknown until verified.
- Completion and closure are distinct. Closure requires required evidence, inspections, financial reconciliation state, and authorized confirmation.
- Warranty references the original Project and relevant evidence without reopening construction history.

## 5. User roles and permission boundaries

| Role | Permitted | Explicitly restricted |
|---|---|---|
| Owner | All operational views, pricing exceptions, WIP override, close/reconciliation, role administration | No bypass of immutable issued evidence or audit |
| Admin/Office | Lead/customer management, estimates if granted, proposals, scheduling, documents, billing references | No unapproved role elevation or financial truth fabrication |
| Estimator | Design revisions, quantities, estimate pricing, draft/issue if granted | No unilateral unusual fee exclusion or contract acceptance |
| Sales | Discovery, Lead/Opportunity, follow-ups, presentation | No independent technical estimate, margin/commission administration |
| Field/Superintendent | Assigned projects, phases, gates, inspections, evidence, crew-days, schedule | No margins, commissions, customer financials, unauthorized close |
| Customer | Own approved milestones, documents, selections/messages when shipped | No internal costs, vendors, staff notes, other customers, operational mutation |
| Integration actor | Narrow named adapter operations with idempotency and mapped identity | No broad user impersonation or hidden authority |

Authorization is deny by default, server-side, role + object + action specific. Every customer query is scoped; every integration has least privilege; every sensitive transition records actor, timestamp, reason, correlation, and before/after evidence.

## 6. Navigation and UX architecture

Primary destinations: **Today · Opportunities · Projects · Calendar · More**. Desktop uses a compact top bar; mobile uses bottom navigation. No persistent left sidebar. Record-level tabs are contextual. More reveals only shipped capabilities and role-authorized tools.

Today answers: What needs a decision? What is blocked or stale? Where are crew/gunite constraints? Which pre-contract actions are due? A failed data lane displays failure, never an all-clear.

Project workspace prioritizes current phase, next readiness, blockers, evidence, schedule, and retained artifacts. Financial data is a separate authorized view. History is searchable/read-only without mutation controls.

## 7. Design system direction

Luxury architectural aesthetic with deep forest green, charcoal, restrained gold, geometric lion branding, premium typography, deliberate spacing, and minimal ornament. Selected legacy charcoal/gold/neutral/spacing tokens are recovered in `packages/ui/tokens.css`.

Exact forest green, lion source, and licensed fonts are open owner decisions. Operational screens use hairline structure, title blocks, explicit units, tabular figures, full reasons, and progressive disclosure. Accessibility requires visible focus, keyboard operation, 44–48px targets, adequate contrast, reduced motion, safe-area support, and truthful loading/error/empty states.

## 8. Canonical domain and data architecture

### Core entities

- **Lead/Opportunity:** source, consent, stage, owner, next action, Customer/Property links.
- **Customer/Property/Communication:** durable identity, site, consent, interactions; no payload-only identity.
- **PoolDesign/DesignRevision:** design inputs, engine/model version, blockers, calculation ledger.
- **QuantityFact:** canonical code, value, unit, calc ID, source revision, digest.
- **Estimate/EstimateLine:** quantity source or direct scope, integer amount, basis, N/A state, approval.
- **Proposal/ProposalVersion:** optimistic draft revision, immutable issue payload/digest, totals and blockers.
- **Contract/ContractAcceptance:** exact ProposalVersion, acceptance evidence, signer/method/time.
- **Job/Project:** contract unit and execution unit, one accepted origin, status and current design revision.
- **ConstructionPhase/Gate/Inspection/Evidence:** template version, requirements, outcome, actor, artifacts.
- **Vendor/ProcurementItem/Receipt:** source-pinned quantities, vendor/reference, dates and cumulative receipt history.
- **Draw/Invoice/Payment/CostTransaction:** eligibility vs externally verified financial facts kept distinct.
- **WarrantyCase/ServiceVisit:** post-close lifecycle linked to Project.
- **AuditEvent/IntegrationLink/IdempotencyRecord:** append-only provenance and external mapping.

### Persistence rules

PostgreSQL is selected conceptually; ORM is undecided. Relational fields support identity, state, authorization, and queries. JSON is appropriate for immutable version snapshots/calculation ledgers with digest and schema version, not as a substitute for canonical identity. Use foreign keys, checks, partial unique indexes, transactions, row locks/conditional updates, forward-only migrations, and idempotency constraints. No production data migration is authorized.

## 9. Application and integration architecture

One Next.js application with server-side use-case orchestration and route handlers. `packages/domain` contains pure rules; `packages/database` later contains persistence/repositories; `packages/ui` contains tokens/primitives; `packages/integrations` contains provider adapters; `packages/config` is added only when justified.

Authority boundaries:

- APEX operational DB: Lead/Customer/Proposal/Contract/Project/schedule/procurement state.
- Design engine: measured quantities and calculation provenance.
- Estimating domain: approved prices and issue blockers.
- Accounting provider: verified invoices, payments and actual costs after adapter acceptance.
- Automation/messaging/signature providers: delivery/evidence adapters only, never silent canonical state.

Start synchronous and transactional. Add queues only for demonstrated asynchronous delivery/retry needs, with idempotency and visible failure. No microservices or agent framework.

## 10. Reusable intellectual property and algorithms

Recovered primitives now in `@apex/domain`: trapezoidal section area, slope length, rectangular volume/wetted area, cf→gallons/cy, swell/waste multipliers, cost-plus fee/total, markup→margin, fail-closed price resolution, and project lifecycle predicates.

Later recovery priorities:

1. Quantity ledger and digest/version model.
2. Step/bench displacement and inset-spa behavior.
3. Layered excavation, backfill/spoil, structure and finishes.
4. Immutable proposal/contract transaction and idempotent retries.
5. Gate/evidence templates, closeout reconciliation and customer-safe projections.
6. Gunite-pivoted schedule and measured crew-day capacity.
7. Collected-GP commission after real-job validation.

Each requires independent hand calculations, invalid-input tests, source/assumption metadata, and at least one unseen real-job validation before trusting coefficients. No private rate or customer fixture is copied.

## 11. Security and data integrity requirements

- Authenticate every staff session; authorize every object/action server-side.
- Decide API-only vs working database defense-in-depth before pilot. Never present disabled/unconfigured RLS as protection.
- Use secure secret management and rotate the historical n8n credential outside this repository.
- Validate uploads by type/size/content; protect evidence with short-lived access, hashes, audit and retention policies.
- Use narrow customer projections and expiring/revocable links; never serialize internal records directly.
- Protect financial mutations with optimistic concurrency, exact-version acceptance, append-only audit, and idempotency.
- Keep unknown invoice/payment/profit states explicit. Staff references are not provider verification.
- Run dependency/secret checks in CI as the project gains code; never commit `.env`, credentials, customer data, or private pricing.

## 12. Implementation sequence and dependencies

1. **Foundation:** lockfile, CI, typecheck/test/build, domain boundaries, owner decision log.
2. **Core platform:** auth, roles, navigation, Customer/Property/Lead identity, audit/idempotency baseline.
3. **First vertical slice:** intake → Customer/Property → Estimate/Proposal → Contract acceptance → Project → construction milestone → billing milestone with unknown external state.
4. **Design and advanced estimating:** calculation ledger, Designer workflow, manual pricing, allowances/change orders, second-job validation.
5. **Construction operations:** gates, inspections, evidence, calendar, crew/gunite, procurement, closeout.
6. **Customer and finance:** portal, verified accounting adapter, reconciliation, collections and commission.
7. **Lifecycle and intelligence:** warranty/service, analytics, evaluated human-approved AI/automation.

Detailed dependencies, deliverables, acceptance criteria and risks are in `docs/roadmap/implementation-plan.md`.

## 13. Testing and acceptance criteria

- Every package typechecks; unit tests and production build run from a frozen lockfile in CI.
- Calculation tests use independent arithmetic and invalid cases; money never floats.
- Domain transition tests cover unauthorized, stale, duplicate, retry, and wrong-version commands.
- Persistence tests use real PostgreSQL for constraints/races; skipped providers are reported as skips.
- Browser tests cover desktop/mobile, keyboard/focus, authorization, recovery, and truthful error states.
- First slice proves duplicate intake does not duplicate Lead; wrong-role mutation fails; issued Proposal cannot change; repeated acceptance creates one Job/Project; closed milestone rejects unauthorized mutation; payment remains unknown without provider evidence.
- Design acceptance requires a second unseen completed job with quantities, issued estimate, costs, collections and commission evidence; an upcoming active job proves gates/evidence.
- Security review confirms no secrets/customer data and tests cross-customer/object access.
- Production release is a separate owner-approved action with backup/restore and recovery evidence.

## 14. Open decisions requiring owner approval

1. Canonical forest green, geometric-lion assets, font licenses and light/dark defaults.
2. Auth provider, deployment topology, final HTTPS origins and pilot users/roles.
3. ORM and whether database defense-in-depth is required for first pilot.
4. Contract reimbursable-cost schedule, allowance/fee implementation and exception approval flow.
5. Customer-link expiry/revocation and automatic communication rules; legal review for SMS/quiet hours.
6. Second completed validation job and upcoming active pilot job.
7. QuickBooks adapter timing and exact authoritative field mapping.
8. Native Contract/e-sign scope vs recorded external acceptance in first slice.

## 15. Explicitly deferred features

- Wholesale legacy migration or production-data import.
- Live QuickBooks, payments, e-sign, SMS, external ordering, or production deployment in the audit phase.
- Freeform/non-rectangular design, automated structural/code approval, equipment-selection automation.
- General CRM analytics, forecasting, route optimization, recurring service billing, vendor portal, inventory/yard management.
- Autonomous AI decisions, customer/financial actions, agent frameworks, microservices and event buses without demonstrated need.
- Broad Pool Service and Concrete Coating specialized workflows before the Designer Pools core works.
