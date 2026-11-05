# Asset Reuse Matrix

Evaluation considers business value, APEX 3.0 alignment, implementation quality, testability, security, integration complexity, maintainability, and time saved. ADOPT/ADAPT entries include exact source paths. Integrated work is limited to low-risk, framework-independent utilities, documentation, configuration, and tokens.

| Legacy asset | Classification | Evidence and rationale | APEX 3.0 action |
|---|---|---|---|
| `apps/designer/src/engine/geometry.ts`, `profile.ts` — trapezoidal area, slope length, rectangular spa math, gallon conversion | **ADAPT** | High proprietary value, understandable math, hand-checks. Full module couples placement/code checks and broader model. | Reimplemented small pure primitives in `packages/domain/src/geometry.ts` with independent tests; remaining engine deferred. |
| `apps/designer/src/engine/excavation.ts` — bank/loose distinction and explicit swell | **ADAPT** | Strong domain rule; complete module has soil/structure assumptions requiring broader validation. | Added `looseVolumeFromBank`; layered excavation/backfill remains a separate validated slice. |
| `apps/designer/src/engine/finishes.ts`, `calc.ts` — explicit waste | **ADAPT** | Simple, useful and testable; no private rates required. | Added `orderedQuantity`; tile/coping/stripe catalog deferred. |
| `packages/pricing-engine/src/index.ts` lines 94–168 — fee arithmetic and fail-closed pricing | **ADAPT** | Integer money and no inferred price are strong controls; full package depends on legacy contracts/digests/catalog. | Added independent fee/margin/approved-price functions and tests. Full estimate engine rebuilt later. |
| `docs/prd/00-foundation.md` — markup vs margin | **ADAPT** | Commercially critical and mathematically verified. | Added `grossMarginRatioFromMarkup`; documented contract caveats. |
| `packages/gate-service/src/proposal.ts` — exact-version, confirmed acceptance, one Job/Project | **ADAPT** | High-value transactional invariant; copying service would import legacy DB/schema. | Added pure lifecycle predicates; transactional adapter must be implemented/tested in first slice. |
| `apps/apex-os/src/design-tokens.css` | **ADOPT (selected values)** | Sourced charcoal/gold and practical neutral/spacing/control values; low dependency cost. | Copied selected values with provenance into `packages/ui/tokens.css`; removed legacy aliases. |
| `apps/apex-os/src/shell.css`, responsive shell components | **ADAPT** | Matches no-sidebar direction and proven responsive behavior, but framework/styles should not be inherited wholesale. | Navigation requirements recorded; implementation waits for core shell stage. |
| `apps/apex-os/src/index.css` plan-sheet hierarchy, tabular figures | **ADAPT** | Differentiated operational UX and field readability. | Design requirements only; no CSS framework import. |
| `apps/designer/src/engine/approvedTakeoff.ts` | **ADAPT** | Quantity codes, ledger and fail-closed export are valuable; current `designer-quantity-v5` contract must be versioned deliberately. | Preserve contract concept in blueprint; implement with Design Studio slice. |
| `packages/contracts/src` runtime contracts/canonical IDs | **ADAPT** | Strong boundary validation; direct import would bring legacy entity assumptions and dependency stack. | Define new contracts per vertical slice; retain digest/immutability concepts. |
| `packages/database/migrations/0001`–`0040` | **REFERENCE** | Rich constraints and invariants, but historical renames, retired RLS and JSON fragmentation. | No schema import. Write clean forward-only migrations after model approval. |
| `packages/database/migrations/0001_core.sql` event/evidence constraints | **ADAPT (concept)** | Append-only events and same-job evidence requirements are valuable controls. | Include in persistence acceptance criteria and new schema design. |
| `packages/database/migrations/0019_rls_retired.sql` | **REFERENCE** | Excellent honest security rationale; not reusable protection. | Threat-model decision required; never claim RLS is active by copying policies. |
| `apps/gate-api/src/customerPage.ts` | **ADAPT (pattern)** | Narrow customer-safe projection reduces accidental exposure. | Rebuild typed projections and authorization tests for portal slice. |
| `apps/gate-api/src/publicLeads.ts`, `workflows/lead-engine/workflows` | **ADAPT** | Consent, attribution, idempotency and malformed-input handling are valuable; n8n/runtime coupling undesirable. | Rebuild intake route/service in first slice; reuse only sanitized contracts and test scenarios. |
| `apps/website` | **REFERENCE** | Marketing site is separate from operating-system clean sheet and has its own content/deployment concerns. | No website import. Preserve content/attribution requirements only. |
| `apps/designer` complete Tauri/Vite application | **REBUILD** | Valuable product behavior, substantial UI/framework/Rust coupling and geometry limitations. | Recover math/rules incrementally; no application directory copy. |
| `apps/apex-os` complete React application | **REBUILD** | Proven workflows but legacy routes/state/API contracts conflict with clean Next.js boundaries. | Rebuild screens by vertical slice using recovered UX principles. |
| `packages/gate-service` complete service | **REBUILD** | Excellent behavioral reference but coupled to legacy PostgreSQL schema and contracts. | Port use-case semantics, not implementation wholesale. |
| `archive/proposal-engine` | **REFERENCE** | Calibration history and commercial evidence; one-job backtest is circular and not current authority. | Exclude runtime, private rates, customer fixtures and coefficients. Use validation checklist only. |
| Whitaker/customer evidence, actual costs, private prices | **REJECT from repository** | Sensitive/customer/commercial data and inadequate independent validation. | Not copied. Owner may supply sanitized, approved validation fixtures later. |
| Dockerfile, Cloudflare deploy configuration, legacy runbooks | **REFERENCE** | Useful operational lessons but deployment topology not approved for APEX 3.0. | No deployment inheritance or production changes. |
| Legacy OIDC/Access configuration | **ADAPT (requirements)** | Role-aware auth is necessary; provider and deployment decision remain open. | Select auth in core-platform stage; test every object/action boundary. |
| Legacy n8n workflows | **REFERENCE** | Deterministic integration patterns, but external orchestration and historical secret exposure. | No import; rotate historical key outside this PR. |
| `sabrathena-final/docs/reference/apex/README.md` | **REFERENCE** | Explicitly reserved pointer, no runtime IP. | No code/assets imported. |
| Generic dashboards, AI agents, freeform design, vendor portal, route optimization | **REJECT for current phase** | Speculative or unsupported by evidence; would expand scope before core lifecycle works. | Reconsider only through approved later-stage requirements. |

## Integration result

ADOPT/ADAPT code is intentionally small: geometry/commercial/lifecycle primitives and selected tokens. No entire legacy directory, runtime dependency, schema, customer artifact, credential, rate card, or deployment configuration was copied. Higher-risk recovery remains specified in the blueprint and roadmap.
