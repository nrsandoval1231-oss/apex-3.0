# APEX 3.0 Implementation Plan

Sequence is dependency-driven. Stages are planning boundaries, not authorization to build everything at once. Each stage ships only after its acceptance criteria pass.

## Stage 0 — Foundation verification

**Dependencies:** owner review of recovered decisions; scaffold branch integration.  
**Scope:** pnpm workspace, one Next.js app, strict TypeScript, pure domain package, lockfile, CI, test conventions, design-token provenance, architecture/blueprint.  
**Deliverables:** executable install/typecheck/test/build; recovered primitives; audit and ADR baseline.  
**Acceptance:** clean checkout installs with frozen lockfile; CI passes; no production workflows claimed; no credentials/customer data; package dependency direction is web → domain/database/ui/integrations, never reverse.  
**Risks:** treating placeholders as implementations; premature ORM/provider decisions.  
**Order:** complete first and keep green throughout.

## Stage 1 — Core platform

**Dependencies:** Stage 0; owner selects auth/deployment direction, pilot roles, canonical brand assets; ORM decision.  
**Scope:** authentication, deny-by-default authorization, responsive shell, PostgreSQL baseline, User/Role, Customer, Property, Lead, FollowUp, AuditEvent, idempotency.  
**Deliverables:** sign-in/out; Today/Opportunities/Projects/Calendar/More shell; Customer/Property/Lead APIs and minimal views; migration/seed strategy using synthetic data only.  
**Acceptance:** cross-customer and wrong-role reads/writes fail; duplicate intake is idempotent; consent/source persist; every mutation audits actor/reason; mobile/keyboard navigation works; backup/restore drill on synthetic data.  
**Risks:** auth added after UI, payload-only customer identity, RLS/security claims without enforcement.  
**Order:** identity/auth → schema → audit/idempotency → shell → Lead/Customer/Property slice.

## Stage 2 — First vertical slice

**Dependencies:** Stage 1; approved proposal/contract acceptance semantics.  
**Scope:** Lead intake → qualification → Customer/Property → simple Estimate → ProposalVersion → confirmed Contract acceptance → one Job/Project → one construction milestone → one billing milestone. Manual design/price inputs are acceptable; no live integrations.  
**Deliverables:** end-to-end transactional use cases, minimal accessible screens, printable proposal, milestone evidence, read-only closed sample, explicit unknown invoice/payment state.  
**Acceptance:** missing price basis blocks issue; stale draft fails; issued version immutable; duplicate/retry acceptance creates exactly one Job/Project; wrong-version acceptance fails; milestone evidence is same-Project; staff invoice reference never displays as verified payment; real PostgreSQL race tests and browser acceptance pass.  
**Risks:** hidden scope expansion, mocking away transaction races, calling mail preparation delivery.  
**Order:** Estimate/Proposal domain → persistence/races → Contract transaction → Project/milestone → billing reference → browser/security acceptance.

## Stage 3 — Design Studio and advanced estimating

**Dependencies:** Stage 2; second completed job and upcoming active job selected; engineering/code assumptions approved.  
**Scope:** DesignRevision, calculation ledger, quantity digest, rectangular geometry expansion, displacement, excavation/structure/finishes, approved takeoff export, allowances/change orders, manual rate provenance.  
**Deliverables:** Designer UI and ordering workbook; quantity-pinned Estimate; version comparison; validation fixtures.  
**Acceptance:** independent hand tests for every formula; invalid profiles fail; quantity digest tampering fails; second unseen job lands within owner-approved tolerance; no unverified caliche/rate defaults; non-rectangular scope explicitly rejected rather than approximated.  
**Risks:** copying legacy limitations, circular calibration, mistaking arithmetic for engineering approval.  
**Order:** contracts/ledger → geometry → excavation/finishes → export → estimate integration → real-job validation.

## Stage 4 — Construction operations

**Dependencies:** Stage 2; Stage 3 for quantity-driven procurement; pilot staff and active job.  
**Scope:** full phases, gates, inspections, evidence upload, tasks/calendar, gunite/crew schedule, crew-days, four-material procurement, closeout and History.  
**Deliverables:** field/office workspaces, protected media, lag/blocker alerts, WIP advisory, procurement receipts, reconciliation checklist.  
**Acceptance:** same-job gate/evidence constraints; upload retry/recovery; unauthorized media denied; no closed-job mutation; expired lag visible within one working day; crew-days captured on closed phases; recovery drill passes.  
**Risks:** field adoption burden, unsafe public media, dual schedule authority, capacity treated as measured before two jobs.  
**Order:** phases/gates/evidence → Today/calendar → closeout → crew/gunite → procurement → capacity calibration.

## Stage 5 — Customer portal and financial integration

**Dependencies:** Stage 4; owner approves link policy; legal/contract decisions; accounting field mapping and non-production provider credentials.  
**Scope:** narrow customer progress/documents/messages; QuickBooks adapter, verified Invoice/Payment/CostTransaction, reconciliation, collections and commission.  
**Deliverables:** revocable audited customer access; retryable idempotent sync with visible failures; estimate-vs-actual and collected-GP reports.  
**Acceptance:** customer isolation tests; no internal vendor/financial leakage; provider retry does not duplicate records; unverified state remains unknown; one real job reconciles proposal → costs → collections → commission with owner sign-off.  
**Risks:** privacy leakage, accounting dual authority, false paid/profit state, commission incentive hidden.  
**Order:** safe projection/portal → read-only accounting sync → reconciliation → verified payments → commission.

## Stage 6 — Lifecycle, intelligence, and controlled automation

**Dependencies:** reliable operational/financial data from prior stages; approved use cases and evaluation sets.  
**Scope:** WarrantyCase/ServiceVisit, referrals, analytics, human-approved drafting, anomaly detection, deterministic notifications.  
**Deliverables:** post-close workflow, role-aware metrics, evaluated copilot prototypes with provenance and approval.  
**Acceptance:** warranty never mutates closed history; metrics reconcile to source; AI cannot execute customer/financial actions without explicit approval; evaluations cover wrong/missing data and permissions.  
**Risks:** speculative feature count, autonomous actions, unreliable training data.  
**Order:** warranty → deterministic metrics/alerts → read-only intelligence → narrowly approved automation.

## Deferred until separately approved

Freeform design, advanced equipment sizing, vendor self-service, inventory, route optimization, recurring service billing, external CRM/PM authority, microservices, event bus, agent framework, production migration and deployment.
