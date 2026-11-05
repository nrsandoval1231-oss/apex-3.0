# Technical Findings

Scope: `apex-operating-system` at `2420390517cef97039b447e362cddd97661de887`, plus the APEX 3.0 scaffold at `561efad104f9c29219c4dd0014ad48659768816f`.

## 1. Architecture

### Valuable patterns

- **Explicit authority boundaries:** Designer owns quantities, pricing owns estimates, PostgreSQL owns operational state, QuickBooks owns accounting, n8n is an adapter. Source: `README.md`, `docs/decisions/ADR-0004-apex-operational-record-authority.md`.
- **Runtime contracts and canonical IDs:** `packages/contracts` validates handoffs and customer-safe shapes.
- **Pure calculation core:** `packages/pricing-engine` and Designer engine modules are separable from UI and persistence.
- **Transactional lifecycle:** `packages/gate-service/src/proposal.ts` binds exact versions, uses idempotency keys, row locks, conditional updates, and one transaction for acceptance → Job → Project → events.
- **Append-only evidence:** migration `0001_core.sql` prevents event update/delete and ties evidence to same-job gate requirements.
- **Customer-safe projection:** `apps/gate-api/src/customerPage.ts` constructs a narrow output rather than serializing internal records.

### Debt and risks

- Multiple deployables and toolchains (Astro, Vite/React, Tauri/Rust, Node API, workflows, Docker/Cloudflare) increase operating and cognitive complexity.
- JSON payloads carry important Lead/customer and proposal data, weakening relational identity and querying.
- Forty migrations encode historical pivots and retired controls; importing them would import archaeology, not a clean canonical model.
- Legacy CI is a local shell script, not an always-on GitHub Actions signal. Provider tests are conditional and a skip is not a pass.
- The archived proposal engine is useful evidence but is not current authority; copying it would create a second pricing/quantity path.

**APEX 3.0 decision:** one Next.js modular monolith; framework-independent domain; PostgreSQL added only with the first persistent slice; provider adapters behind ports; no event bus, microservices, agent framework, or legacy application directories.

## 2. Recovered algorithms and business rules

| Algorithm / rule | Exact legacy source | Inputs → outputs | Assumptions and limitations | Validation evidence / APEX 3.0 action |
|---|---|---|---|---|
| Longitudinal section area | `apps/designer/src/engine/geometry.ts`, `profile.ts` | Piecewise runs/depths → square feet; trapezoidal sum | Exact for straight rectangular slopes; not arbitrary curves/freeform shapes | Hand-check 35 + 66.5 + 36 = 137.5 sf; independently reimplemented/tested |
| Sloped floor length | `geometry.ts`, `profile.ts` | Run and depth delta → hypotenuse sum | Rectangular width and planar segments | 10 + √(14²+2.5²) + 6; independently tested |
| Pool gross/net volume | `geometry.ts` | Section area × width; subtract steps/benches | Objects placed in rectangular envelope; invalid input reconciliation needed | Legacy hand-checks; requirements preserved, full engine deferred |
| Spa volume and wetted area | `geometry.ts` | L/W/D → cf and sf | Rectangular spa; benches not deducted in v1 | 6×6×3.5 = 126 cf; 36 + 2×3.5×12 = 120 sf; independently tested |
| Inset spa deduction | `geometry.ts` | Spa footprint × local shallow depth; add spa volume back | Uses first station depth; placement limitations | Legacy attached/inset tests; preserve requirement before broader engine |
| Gallon conversion | `geometry.ts`, `units.ts` | Cubic feet × 7.48052 → US gallons | US liquid gallons; floating-point display rounding required downstream | 126 cf = 942.54552 gal; independently tested |
| Excavation states | `apps/designer/src/engine/excavation.ts` | Bank cf/27; loose = bank × (1+swell); compacted via yield | Vertical sidewalls; layered contiguous soil; per-layer job inputs; no honest caliche default | 100 BCY at 25% swell = 125 LCY independently tested; full layered integration deferred |
| Backfill/spoil/trucks | `excavation.ts` | Cut − water − shell; blend yields/swell; ceil haul/capacity | Reuses excavated blend unless job says otherwise; shell placeholder superseded by structure | Preserve rules and warnings; require independent job validation |
| Finish order quantities | `apps/designer/src/engine/finishes.ts`, `calc.ts` | Net × (1+waste); tile area = LF × inches/12; coping ceil | Waste explicit; shared spa dam wall may need deduction; straight-run coping | 900 sf at 5% = 945 sf independently tested; full finishes deferred |
| Quantity export | `apps/designer/src/engine/approvedTakeoff.ts` | Approved result → canonical codes, values, units, calc ledger | Blocks code/safety failures and out-of-envelope structure; current model `designer-quantity-v5` | **ADAPT concept**, do not copy UI/model wholesale |
| Fee on direct cost | `packages/pricing-engine/src/index.ts` | Safe integer cents × integer bps, rounded once | Markup, not margin; no tax/allowance logic in primitive | $120,000 at 3,000 bps → $36,000 fee, $156,000 total; independently tested |
| Margin from markup | `docs/prd/00-foundation.md` | markup/(1+markup) | Ratio, not percentage display | 30% → 23.0769%; independently tested |
| Fail-closed pricing | `packages/pricing-engine/src/index.ts` | Approved quantities + manual measured/direct prices → lines/blockers/total | Missing price/basis/quantity blocks issue; direct N/A explicit | Independent resolver tests; full digest/line catalog integration deferred |
| Exact-version acceptance | `packages/gate-service/src/proposal.ts` | Issued version + confirmation + expected revisions → one Job/Project | Admin/office authority, transactional database, idempotency | Lifecycle predicate independently tested; database race behavior must be retested in new adapter |
| Crew capacity | `archive/proposal-engine/crew.mjs`, PRD 06 | Elapsed/lag/crew-days; T=max(technical minimum,N×C/5) | Estimated 13.7 crew-days; saturation can move from 3–5 | **REFERENCE**, not accepted constant; collect two pools of actuals |
| Commission | PRD 00/04 and decision register | Estimated advance + collected-GP true-up | Legal/collections/exclusion rules; chosen cost-inflation incentive | **REBUILD later** with real-job fixtures; not integrated now |

### Calculation precision and test policy

Money uses safe non-negative integer cents and integer basis points. Geometry remains floating-point with explicit units and tight hand-check tolerances; display rounding must not mutate canonical inputs. Every future recovered function needs an independently derived fixture, invalid-input tests, and provenance. Rates, waste, soil, and code assumptions are inputs with source/approval metadata—not hidden constants.

Focused legacy test execution was attempted in this environment. Install completed, but test execution was blocked by workspace/tooling resolution in the sandbox (missing local Vitest resolution and base-tsconfig loading), not by observed assertion failures. These attempts are **not passes**. APEX 3.0's newly extracted primitives were instead verified in a clean workspace with independent tests; see `docs/audits/validation-report.md`.

## 3. Data integrity and unified model

### Legacy fragmentation

- Lead identity and address are read from `accepted_payload`; Customer and Property are not normalized canonical entities.
- Job and Project share an ID in the current acceptance path. That simplifies exactly-once creation but conflates contract/job and execution concerns for APEX 3.0.
- Proposal JSON is appropriately immutable evidence, but operational query fields should remain relational.
- Historical migrations retain renamed/replaced concepts such as draw eligibility → job draws and retired RLS.

### Proposed APEX 3.0 canonical model (no migration executed)

- **Party/identity:** `User`, `Role`, `Permission`, `Customer`, `Communication`, `Consent`.
- **Location/opportunity:** `Property`, `Lead`, `Opportunity`, `FollowUp`, `SourceAttribution`.
- **Design/commercial:** `PoolDesign`, `DesignRevision`, `CalculationLedger`, `QuantityFact`, `Estimate`, `EstimateLine`, `Allowance`, `Proposal`, `ProposalVersion`, `Contract`, `ContractAcceptance`, `ChangeOrder`.
- **Execution:** `Job`, `Project`, `ConstructionPhase`, `Gate`, `GateRequirement`, `Inspection`, `Evidence`, `ScheduleEvent`, `CrewDay`, `Vendor`, `ProcurementItem`, `Receipt`.
- **Finance/lifecycle:** `Draw`, `Invoice`, `Payment`, `CostTransaction`, `Reconciliation`, `CommissionStatement`, `WarrantyCase`, `ServiceVisit`.
- **Cross-cutting:** `AuditEvent`, `IntegrationLink`, `IdempotencyRecord`.

Required invariants: Customer may have many Properties; Lead converts to at most one Opportunity; Project belongs to one Customer/Property and one accepted Contract; a ProposalVersion pins design/quantity/pricing digests; acceptance binds exactly one Contract/Job/Project; issued versions and ledger/evidence records are immutable; money is integer cents; closed operational records reject mutation; external IDs are mappings, not canonical identity.

## 4. Security findings

- **RLS is not an active legacy safeguard.** Migration `0019_rls_retired.sql` documents owner bypass and missing claims, then disables RLS. The API is the only enforcement point. APEX 3.0 must not claim database-level isolation unless it is actually configured and tested.
- **Role checks exist** in service/API code and customer projections are intentionally narrow. Retain the pattern, with deny-by-default server authorization and object-level checks on every query/mutation.
- **Historical secret exposure remains an operational action.** `STATUS.md` says the purged n8n API key still requires rotation. No key was copied; owner confirmation is needed outside this PR.
- **Evidence protection:** storage keys, hashes, protected galleries, upload receipts, and size limits are valuable. Add content validation, malware policy, retention, signed URL expiry, and access audit in the new design.
- **Financial controls:** optimistic revisions, exact-version signing, immutable events, and closed-job mutation refusal are strong. Actual payment/invoice truth must come from accounting, never staff labels alone.
- **Secrets/data:** only placeholder configuration was added. No production secrets, tokens, private pricing, customer fixtures, or production data entered APEX 3.0.

## 5. APEX 3.0 foundation assessment

**Strong:** correct modular-monolith intent, strict TypeScript, simple pnpm workspace, clear package responsibilities, and no premature production integration.

**Corrected by this audit:** executable `@apex/domain` package with tests; recovered pure utilities and lifecycle invariants; sourced UI tokens; root lockfile; locally verified install/typecheck/test/build; authoritative blueprint/roadmap; explicit authority and security boundaries. A GitHub Actions workflow could not be installed because the authenticated GitHub connection lacks workflow-file write scope; remote CI remains a merge condition.

**Still unverified:** Next.js runtime beyond production build, database/ORM choice, auth provider, deployment target, browser UX, real integrations, and production operations. Placeholder directories are boundaries, not implementations. Prisma was mentioned in the original placeholder but is not an accepted ORM decision.
