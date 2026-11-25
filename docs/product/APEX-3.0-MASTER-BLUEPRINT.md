# APEX 3.0 Master Blueprint

Status: Canonical product blueprint. Consolidated on 2026-11-25 from the recovered master baseline and the owner-directed growth vision of 2026-11-10 (formerly `docs/product/blueprint.md`).
Authority: The single product-direction reference for APEX 3.0. It describes intended direction; it does **not** assert that a capability is implemented, or authorize production deployment, integrations, advertising spend, customer communications or external account connections. What is shipped is recorded in the root `README.md`.
Precedence: `AGENTS.md` (owner-locked stack, 2026-11-05) and ADR-0001 (brand) govern where this document is less specific. Evidence: `docs/audits/legacy-repository-inventory.md`, `technical-findings.md`, the decision reconciliation and `owner-decision-review.md`.

## 1. North star and objectives

**One APEX operating system, three specialties, one customer relationship, one commercial and operational truth.**

> Capture once, calculate once, approve once, and carry the same identifiers and evidence from first click through reconciliation.

APEX captures demand, qualifies opportunities, closes business, coordinates execution, retains evidence, turns permissioned completed work into approved marketing, and learns which activities generate profitable contracts. Sophisticated infrastructure stays behind a simple, premium interface.

**Operating loop:** Demand → Lead → Qualification / follow-up → Design / Estimate → Issued Proposal → Explicit acceptance → Job + Project → Delivery / closeout → Permissioned project media / reviews / referrals → New demand.

Objectives:

1. One Customer/Property/Project identity and one operational truth across all divisions.
2. Shorter lead response, estimate turnaround and construction cycle time without hiding staffing constraints.
3. Quantity-backed estimates, exact-version approvals and auditable financial transitions.
4. Daily visibility into blockers, crew/gunite constraints, aging work and decisions, not decorative metrics.
5. Clean, evolvable architecture: one deployable application with replaceable external adapters.
6. Truthful unknowns: no fabricated sends, signatures, prices, payments, profit, code compliance, ROI or AI certainty.
7. Measurable conversion over dashboards and premature complexity.

## 2. Divisions and growth model

Scope: the APEX parent brand and three operating divisions.

| Division | Demand angle | Primary content | Commercial conversion |
| --- | --- | --- | --- |
| Designer Pools | Aspirational outdoor living, family memories, West Texas modern resort | Cinematic architecture, family storytelling, blueprint-to-reality, construction craftsmanship | Qualified design consultation → scope / estimate / proposal |
| Concrete Coating | Beautiful, durable surface transformations | Authentic before/after, surface preparation, material details, residential/commercial applications | Qualified quote request → site assessment / proposal |
| Design & Renovation | Transforming how people live in their spaces | Room transformations, architectural concepts, finishes, design process | Qualified renovation consultation → scope / proposal |

Each division has its own creative, landing pages, qualification questions and conversion metrics. Identity, attribution, follow-up, customer history, approvals and reporting are shared. Cross-sell only when relevant and consent-compliant. The Designer Pools core workflow comes first; specialized Concrete Coating and Pool Service workflows wait until it works.

**Channels:** Facebook/Meta paid and organic, Instagram posts/carousels/Reels, Google Search and local, SEO, the APEX website, customer referrals, builder/realtor/trade partners, and permissioned lead reactivation. Meta and Instagram are distinct channel labels for creative and attribution, within platform reporting limits.

**Optimization:** Source → inquiry → qualified lead → consultation → proposal → signed contract → attributable gross profit (only when authoritative pricing and cost data exist). Reach, likes, ad duration and clicks are never revenue. ROI and financial actuals are never fabricated. Budget changes require explicit approval.

## 3. Confirmed product requirements

- Intake creates a Lead/Opportunity, never a construction Project.
- Consent and attribution are retained; communication delivery is recorded only when confirmed.
- One canonical Customer/Property identity may hold opportunities and work across divisions; uncertain matches are never merged silently.
- Sales owns discovery/presentation; the estimator owns the estimate; exceptions require written approval.
- The designer owns measured quantities; estimating owns prices; operational PostgreSQL owns workflow state; accounting (QuickBooks) remains the external authority until an approved adapter proves otherwise.
- Every quantity has code, value, unit, source revision and calculation provenance.
- Every price has an approved amount and basis or an explicit not-applicable decision. Missing inputs block issue.
- Money uses integer cents; fee rates use integer basis points. Markup and margin are labeled correctly.
- Draft proposals use optimistic revisions. Issued versions are immutable and pin quantity/pricing evidence.
- Confirmed acceptance of the exact issued version idempotently creates one Job and Project.
- Construction gates, evidence and inspections share the same Project identity. Financial eligibility is not proof of invoice or payment.
- Closeout requires reconciliation; closed records are read-only and retained evidence stays accessible to authorized users.
- Server-side role and object authorization applies to every read and mutation; financial and approval events are auditable.

## 4. Business capability map

| Domain | Initial requirement | Later expansion |
|---|---|---|
| Executive | Today: overdue, blocked, unassigned, approvals, stale/failed lanes | Cross-domain analytics after sufficient real data |
| Intake/CRM | Division, source, consent, qualification, stage, owner, next action | Campaign ROI, attribution analytics, external CRM adapter |
| Customer | Customer, Property, contacts, consent, timeline | Household/commercial relationships, preferences, referrals |
| Marketing | Brand/asset library with provenance and rights, briefs, drafts, versions, approvals, schedule | Approved publishing, receipts, metrics, project-to-content loop |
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

## 5. End-to-end customer/project lifecycle

`Lead → Opportunity → Customer + Property → DesignRevision → Estimate → ProposalVersion → ContractAcceptance → Job + Project → Phase/Gate/Evidence → BillingMilestone → Reconciliation → ClosedHistory → Warranty/Referral`

- Customer and Property may be resolved or created during qualification; duplicates require explicit merge governance.
- Design and Estimate revisions remain pre-contract until acceptance. Changes after acceptance use a ChangeOrder, never mutation of issued evidence.
- A Job is the contracted unit of work; a Project is its execution. They are linked but distinct.
- A BillingMilestone records eligibility and external references. Invoice/payment truth stays unknown until verified.
- Completion and closure are distinct. Closure requires required evidence, inspections, financial reconciliation state and authorized confirmation.
- Warranty references the original Project and its evidence without reopening construction history.
- Completed projects may feed marketing only through explicitly consented, human-reviewed media and stories (section 11).

## 6. User roles and permission boundaries

| Role | Permitted | Explicitly restricted |
|---|---|---|
| Owner | All operational views, pricing exceptions, WIP override, close/reconciliation, role administration | No bypass of immutable issued evidence or audit |
| Admin/Office | Lead/customer management, estimates if granted, proposals, scheduling, documents, billing references | No unapproved role elevation or financial truth fabrication |
| Estimator | Design revisions, quantities, estimate pricing, draft/issue if granted | No unilateral unusual fee exclusion or contract acceptance |
| Sales | Discovery, Lead/Opportunity, follow-ups, presentation | No independent technical estimate, margin/commission administration |
| Field/Superintendent | Assigned projects, phases, gates, inspections, evidence, crew-days, schedule | No margins, commissions, customer financials, unauthorized close |
| Customer | Own approved milestones, documents, selections/messages when shipped | No internal costs, vendors, staff notes, other customers, operational mutation |
| Integration actor | Narrow named adapter operations with idempotency and mapped identity | No broad user impersonation or hidden authority |

Authorization is deny-by-default, server-side, and specific to role, object and action. Every customer query is scoped; every integration has least privilege; every sensitive transition records actor, timestamp, reason, correlation and before/after evidence.

## 7. Navigation and UX architecture

Primary destinations: **Today · Opportunities · Projects · Calendar · More**, with Marketing Studio as a clearly named destination once shipped. Desktop uses a compact top bar; mobile uses bottom navigation. No persistent left sidebar. Record-level tabs are contextual. More reveals only shipped capabilities and role-authorized tools. Evidence, process logs and configuration stay out of primary views.

**Today** answers: What needs a decision? What is blocked or stale? Where are crew/gunite constraints? Which pre-contract actions are due? It lists new inquiries needing action, overdue follow-ups, unassigned opportunities, upcoming consultations and stalled proposals alongside project tasks, milestones and blockers. Each item has a clear owner and next action. A failed data lane displays failure, never an all-clear.

**Opportunities** keep a persistent Lead distinct from Customer/Property and Project: division, source/channel, UTM/campaign identifiers, landing page, consent and provenance, contact details, qualification, stage, owner, next action, notes and history, with deduplication, idempotent intake and explicit promotion through approved commercial stages.

**Projects** prioritize current phase, next readiness, blockers, evidence, schedule and retained artifacts. Financial data is a separate authorized view. History is searchable and read-only.

## 8. Brand and design system

Brand values are fixed by ADR-0001 and owned by `packages/ui/tokens.css`:

- Official APEX geometric lion and wordmark from the supplied brand kit (never approximated); tagline **APEX GETS IT DONE.**
- Parent charcoal `#2B2B2B` and white; division accents **Designer Pools blue `#078CCC`**, **Concrete Coating gold `#B58C50`**, **Design & Renovation aqua `#A6D0D0`**.
- Montserrat for headlines and interface labels; Open Sans for body copy.

Visual context is authentic West Texas architecture: limestone, timber/steel, dramatic skies, fire/water interplay, shade- and wind-aware outdoor living. Operational screens use hairline structure, title blocks, explicit units, tabular figures, full reasons and progressive disclosure. Accessibility requires visible focus, keyboard operation, 44–48px targets, adequate contrast, reduced motion, safe-area support and truthful loading/error/empty states.

## 9. Canonical domain and data architecture

### Core entities

- **Lead/Opportunity:** division, source, consent, stage, owner, next action, Customer/Property links.
- **Customer/Property/Communication:** durable identity, site, consent, interactions; no payload-only identity.
- **PoolDesign/DesignRevision:** design inputs, engine/model version, blockers, calculation ledger.
- **QuantityFact:** canonical code, value, unit, calc ID, source revision, digest.
- **Estimate/EstimateLine:** quantity source or direct scope, integer amount, basis, N/A state, approval.
- **Proposal/ProposalVersion:** optimistic draft revision, immutable issue payload/digest, totals and blockers.
- **Contract/ContractAcceptance:** exact ProposalVersion, acceptance evidence, signer/method/time.
- **Job/Project:** contract unit and execution unit, one accepted origin, status and current design revision.
- **ConstructionPhase/Gate/Inspection/Evidence:** template version, requirements, outcome, actor, artifacts.
- **Vendor/ProcurementItem/Receipt:** source-pinned quantities, vendor/reference, dates and cumulative receipt history.
- **Draw/Invoice/Payment/CostTransaction:** eligibility kept distinct from externally verified financial facts.
- **WarrantyCase/ServiceVisit:** post-close lifecycle linked to Project.
- **Campaign/Asset/CreativeBrief/ContentVersion/Approval/PublishReceipt:** marketing plans, provenance and rights, exact-artwork approvals, schedules, publish intent and provider receipts.
- **AuditEvent/IntegrationLink/IdempotencyRecord:** append-only provenance and external mapping.

### Persistence rules

PostgreSQL with Drizzle ORM and Drizzle Kit (owner-locked). Relational fields carry identity, state, authorization and queries. JSON suits immutable version snapshots and calculation ledgers with a digest and schema version, never as a substitute for canonical identity. Use foreign keys, checks, partial unique indexes, transactions, row locks/conditional updates, forward-only migrations and idempotency constraints. No production data migration is authorized.

## 10. Application and integration architecture

One deployable modular monolith on the owner-locked stack in `AGENTS.md`: Next.js App Router and React, Cloudflare Workers via OpenNext, Hyperdrive/PostgreSQL/Drizzle, Better Auth, and R2 for private object storage. `packages/domain` holds pure rules; `packages/database` persistence; `packages/ui` tokens and primitives; `packages/integrations` provider adapters; `packages/config` only when justified. No microservices, Redis, queues, event bus or agent framework without demonstrated need and owner approval. Start synchronous and transactional; add asynchronous delivery only with idempotency and visible failure.

Authority boundaries:

- **APEX operational database:** leads, customers, opportunities, proposals, contracts, projects, schedules, procurement, campaigns, brand rules, assets, briefs, content versions, approvals, publish intent, receipts and reporting.
- **Design engine:** measured quantities and calculation provenance.
- **Estimating domain:** approved prices and issue blockers.
- **Accounting provider (QuickBooks):** verified invoices, payments and actual costs, through a bounded adapter after acceptance.
- **n8n (external orchestrator):** scheduled research, brief generation, rendering, bounded quality checks, approval notifications, approved publication attempts and metrics retrieval, through idempotent, authenticated, least-privilege commands. Execution IDs and errors are stored in APEX; business state never lives only in n8n.
- **Meta Graph API:** official permitted publishing surfaces and professional-account prerequisites only. Organic publishing is separate from paid campaign management, and neither is enabled by a successful render. Respect rate limits, retries, duplicate-publish prevention and explicit receipts.
- **Messaging and signature providers:** delivery and evidence adapters only, never silent canonical state.

## 11. Marketing Studio

**Product promise:** Same brand. Different story. Every time.

Marketing Studio is a first-class capability inside APEX OS, not a separate app. APEX/PostgreSQL is the authority for content plans, asset metadata, division, brief, approval status, schedules, publishing receipts, campaign links and results. R2 stores original, approved and generated assets privately.

**Workflow:**

1. Choose division, campaign goal, audience and approved asset pool.
2. Review AI-assisted original concepts and caption/overlay variations.
3. Generate branded image posts, carousels and, later, Reels.
4. Inspect previews, edit copy, regenerate individual elements, approve or reject.
5. Schedule approved assets for Instagram and Facebook.
6. Verify platform publication receipts and collect available engagement and attribution.
7. Relate attributable inquiries and signed business to the campaign without overclaiming causality.

**Creative inputs:** the approved logo and brand kit, division colors, licensed assets, permissioned real project media, design concepts, past posts, approved copy and content research. Third-party copyrighted imagery and competitor ads are never republished as APEX originals.

**Signature Designer Pools platform:** "Build the Backyard. Create the Memories.", supported by stories such as "More Than a Backyard", childhood memories, family gatherings and shared experiences, paired with modern-ranch and resort-style concepts. Balance aspirational visuals with real craftsmanship and project proof. AI-generated concepts are always distinguished from completed APEX projects.

**Content rotation (initial target):** three APEX posts per week in total, not per division, until quality and performance justify more.

- Monday: aspiration / architectural dream. Wednesday: emotion / lifestyle. Friday: transformation / craft / design process.
- Rotate architectural style, composition, camera angle, people, light/time of day, featured materials, emotional hook, format and division.
- Avoid identical headlines within 90 days, near-identical compositions within 30 days, consecutive identical story categories and more than two consecutive dusk/night visuals. These are adjustable creative-policy defaults, not immutable business rules.

**Research:** study publicly accessible Meta Ad Library signals (for example Anthony & Sylvan and other relevant pool, coating and renovation advertisers) for patterns, formats, hooks and longevity. Record source, date and uncertainty; ad duration is not proof of profitability. Output is original APEX concepts. Premium architectural firms such as Foxterra are design inspiration only: never imply affiliation or copy their work.

**Governance:** human approval before any publishing in initial releases; no automatic ad spend or budget changes. Consent, image rights, truthful project claims, platform permissions and failure/retry receipts are required. Never message real customers or publish unapproved content. Protect Meta credentials and private media, using bounded, expiring delivery URLs where required.

## 12. Reusable intellectual property and algorithms

Recovered primitives in `@apex/domain`: trapezoidal section area, slope length, rectangular volume/wetted area, cf→gallons/cy, swell/waste multipliers, cost-plus fee/total, markup→margin, fail-closed price resolution, and project lifecycle predicates.

Later recovery priorities:

1. Quantity ledger and digest/version model.
2. Step/bench displacement and inset-spa behavior.
3. Layered excavation, backfill/spoil, structure and finishes.
4. Immutable proposal/contract transaction and idempotent retries.
5. Gate/evidence templates, closeout reconciliation and customer-safe projections.
6. Gunite-pivoted schedule and measured crew-day capacity.
7. Collected-GP commission after real-job validation.

Each requires independent hand calculations, invalid-input tests, source/assumption metadata, and at least one unseen real-job validation before its coefficients are trusted. No private rate or customer fixture is copied.

## 13. Security and data integrity requirements

- Authenticate every staff session; authorize every object and action server-side.
- Decide API-only versus database defense-in-depth before pilot. Never present disabled or unconfigured RLS as protection.
- Use secure secret management; rotate the historical n8n credential outside this repository.
- Validate uploads by type, size and content; protect evidence with short-lived access, hashes, audit and retention policies.
- Use narrow customer projections and expiring, revocable links; never serialize internal records directly.
- Protect financial mutations with optimistic concurrency, exact-version acceptance, append-only audit and idempotency.
- Keep unknown invoice/payment/profit states explicit. Staff references are not provider verification.
- Run dependency and secret checks in local CI; never commit `.env` files, credentials, customer data or private pricing.

## 14. Delivery sequence and gates

Platform sequence:

1. **Foundation:** lockfile, local CI, typecheck/test/build, domain boundaries, owner decision log.
2. **Core platform:** auth, roles, navigation, Customer/Property/Lead identity, audit/idempotency baseline.
3. **First vertical slice:** intake → Customer/Property → Estimate/Proposal → Contract acceptance → Project → construction milestone → billing milestone with unknown external state.
4. **Design and advanced estimating:** calculation ledger, designer workflow, manual pricing, allowances/change orders, second-job validation.
5. **Construction operations:** gates, inspections, evidence, calendar, crew/gunite, procurement, closeout.
6. **Customer and finance:** portal, verified accounting adapter, reconciliation, collections and commission.
7. **Lifecycle and intelligence:** warranty/service, analytics, evaluated human-approved AI/automation.

Growth slices, built alongside the platform:

- **A — Revenue foundation:** durable three-division Leads/Opportunities with attribution, consent, dedup/idempotency, owner and next action; website intake → Opportunities → Today; real PostgreSQL, tenant/role and browser tests. No premature Job creation.
- **B — Marketing Studio foundation:** brand/asset library with provenance and rights, content calendar, brief/post drafts, preview, versioning, creative-history rotation, approvals. A first batch of 12 distinct monthly concepts across divisions. No live publishing.
- **C — Creative production:** n8n workflows for original copy, branded static images/carousels, render/QA and review; Reels later with approved footage. Outputs replaceable and retry-safe.
- **D — Approved publishing:** Instagram and Facebook with verified identities and permissions, scheduled publishing with explicit approval, idempotency, failure handling and provider receipts. Never silent auto-posting.
- **E — Revenue intelligence:** UTM/campaign lineage into CRM, qualified-lead and signed-contract outcomes, financial truth only from verified authorities, division/channel reporting and controlled experimentation.
- **F — Project-to-content loop:** completed projects nominate approved images and customer stories, contingent on explicit rights, consent and human review.

Detailed dependencies, deliverables, acceptance criteria and risks for the platform sequence are in `docs/roadmap/implementation-plan.md`. Every implementation is its own scoped PR with verification.

**Release gates:** exact-commit review, local CI with disposable PostgreSQL, migration verification, desktop/mobile browser acceptance, live staging identity and persistence smoke, tenant isolation, secrets check, and no production deployment without separate owner authorization.

## 15. Testing and acceptance criteria

- Every package typechecks; unit tests and the production build run from a frozen lockfile in local CI.
- Calculation tests use independent arithmetic and invalid cases; money never floats.
- Domain transition tests cover unauthorized, stale, duplicate, retry and wrong-version commands.
- Persistence tests use real PostgreSQL for constraints and races; skipped providers are reported as skips.
- Browser tests cover desktop/mobile, keyboard/focus, authorization, recovery and truthful error states.
- The first slice proves: duplicate intake does not duplicate a Lead; wrong-role mutation fails; an issued Proposal cannot change; repeated acceptance creates one Job/Project; a closed milestone rejects unauthorized mutation; payment stays unknown without provider evidence.
- Design acceptance requires a second unseen completed job with quantities, issued estimate, costs, collections and commission evidence; an upcoming active job proves gates and evidence.
- Security review confirms no secrets or customer data and tests cross-customer/object access.
- Production release is a separate owner-approved action with backup/restore and recovery evidence.

## 16. Success measures

- Share of inquiries captured with source, division and consent provenance.
- Time to first human action and overdue follow-up rate.
- Qualified lead → consultation → proposal → signed-contract conversion by division.
- Cost per qualified lead and per contract, only when spend data are verified.
- Approved creative throughput, approval time, publication success and retry/duplicate rate.
- Creative diversity (repeat detection), factual/rights compliance and brand consistency.
- Attributable gross profit only with verified costs and properly scoped attribution.

## 17. Decisions

Decided: the application stack, auth (Better Auth), ORM (Drizzle), hosting (Cloudflare Workers/OpenNext, Hyperdrive, R2) and local-only CI are owner-locked in `AGENTS.md` (2026-11-05). Brand colors, typography, tagline and lion artwork are fixed by ADR-0001.

Open, requiring owner approval before the dependent stage:

1. Final HTTPS origins, pilot users and roles.
2. Whether database defense-in-depth (beyond server-side authorization) is required for the first pilot.
3. Contract reimbursable-cost schedule, allowance/fee implementation and exception approval flow.
4. Customer-link lifetime/revocation policy and automated communication rules, with legal review for SMS and quiet hours. (Proposal review links are currently expiring and revocable with a 30-day cap; that implementation default still needs owner and legal approval.)
5. The completed validation job and the upcoming active pilot job.
6. QuickBooks adapter timing and exact authoritative field mapping.
7. Native contract/e-sign scope versus recorded external acceptance in the first slice.
8. A vector division asset for large-format print.

## 18. Deferred features and non-goals

- Wholesale legacy migration or production-data import.
- Live QuickBooks, payments, e-sign, SMS, external ordering or production deployment without separate authorization.
- Freeform/non-rectangular design, automated structural/code approval, equipment-selection automation.
- General CRM analytics, forecasting, route optimization, recurring service billing, vendor portal, inventory/yard management.
- Autonomous AI decisions or customer/financial actions; a fully autonomous marketing agent; agent frameworks, microservices and event buses without demonstrated need.
- Automatic ad spend, scraping that violates platform access rules, invented testimonials or fabricated project photos.
- Real customer messaging without consent and an approved provider integration.
- Replacing QuickBooks authority, or redesigning the public website merely to launch CRM.
- Decorative dashboards in place of real records.
- Specialized Pool Service and Concrete Coating workflows before the Designer Pools core works.
