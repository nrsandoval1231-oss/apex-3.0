# Legacy Repository Inventory

Audit date: 2026-11-05  
Destination: `nrsandoval1231-oss/apex-3.0`  
Method: authenticated repository metadata search across all 42 owned repositories; README/code searches for `apex`, `Apex Designer Pools`, and pool manifests; full default-branch clone and source/history inspection of the direct legacy candidate; authenticated inspection of the new repository and the secondary reference.

## Coverage statement

All 42 repositories visible to the authenticated owner account were screened. Three contained direct APEX evidence. `apex-operating-system` received the deep audit: 946 tracked files, 320 default-branch commits, four branches, 39 pull requests, application/package/workflow source, 40 migrations, tests, deployment configuration, design assets, and PRDs. All three non-main branches are fully merged (`0` commits ahead), so no unmerged implementation was found there. `sabrathena-final` contains only a reserved pointer, not a second APEX implementation.

Limitations: code search indexes default branches rather than every historical blob; external organizations, deleted repositories, local-only work, third-party vendor accounts, deployed databases, and production services were not accessible. No claim is made about those sources. No production system or customer record was accessed. The legacy repository was not modified.

## Direct candidates

| Repository | Visibility / branch | Latest audited commit | Purpose and scope | Audit result |
|---|---|---|---|---|
| `nrsandoval1231-oss/apex-operating-system` | Public / `main` | `2420390517cef97039b447e362cddd97661de887` — 2026-10-25 | Consolidated APEX 2.0: marketing/intake, Designer, approved takeoffs, pricing, proposals, jobs/projects, construction gates, scheduling, procurement, customer pages, closeout | Deep-audited. Principal source of product and technical intelligence. Production-shaped, but its own `STATUS.md` keeps pilot acceptance open. |
| `nrsandoval1231-oss/apex-3.0` | Private / `main`; scaffold on `feat/foundation-scaffold` | Main `0f344c184581652a3b6284d78aa32b725cd8a766`; scaffold `561efad104f9c29219c4dd0014ad48659768816f` | Clean-sheet modular-monolith destination | Audited. Main contains only a README; draft PR #1 carries the minimal scaffold. Integration branch is based on the scaffold so the foundation is tested rather than ignored. |
| `nrsandoval1231-oss/sabrathena-final` | Private / `main` | `e47ac5d01ba5cce5c8d2a0b20089b964ec353eb5` — 2026-10-29 | Separate SabrAthena product with `docs/reference/apex/README.md` | Reference-only. Its APEX file explicitly reserves the directory, prohibits importing pool geometry/private pricing, and contains no runtime APEX implementation. |

## Legacy component map

| Area | Evidence | Status supported by source |
|---|---|---|
| Public website and intake | `apps/website`, `apps/gate-api/src/publicLeads.ts`, `workflows/lead-engine` | Implemented; Astro site, consent/attribution, tagged lead intake, duplicate/malformed-input fixtures. Production configuration deliberately fails closed. |
| Designer | `apps/designer/src/engine`, `src-tauri` | Extensive rectangular pool/spa geometry, profiles, excavation, structure, finishes, hydraulics, plan/section UI, workbook export. Not a general freeform-geometry engine. |
| Contracts/domain | `packages/contracts`, `packages/domain` | Runtime contracts, canonical IDs, role errors, customer-safe projections. |
| Pricing | `packages/pricing-engine` | Manual approved prices, integer cents, quantity/digest pinning, fail-closed issue blockers. No inferred rate card. |
| Operational workflow | `packages/gate-service`, `apps/gate-api` | Proposal versioning/signing, exactly-once job/project creation, phases, gates, evidence, scheduling, closeout. |
| Operations UI | `apps/apex-os` | Owner/office and responsive field workflows, Today, Calendar, History, proposal preview, material tracking, jobsite photos. |
| Persistence | `packages/database/migrations/0001`–`0040` | Forward-only PostgreSQL schema with constraints, immutable evidence/events and operational projections. RLS was later explicitly disabled; API is the enforcement point. |
| Historical pricing | `archive/proposal-engine` | Calibration/reference implementation and Whitaker evidence. Not current proposal authority. One-job backtest is not independent validation. |
| Verification/deployment | `scripts/ci.sh`, `docs/apex2/validation`, `Dockerfile`, `deploy/cloudflare` | Extensive local evidence; provider-dependent tests skip without PostgreSQL/S3 configuration. No GitHub Actions on legacy main. |

## Significant product history

- PR #9 consolidated APEX work into one monorepo; PR #10 consolidated six satellites. The current `archive/imported-repositories/README.md` is a pointer, not additional source trees.
- PRs #5–#8 established the Designer → approved takeoff → proposal chain and corrected write/evidence fallbacks.
- PR #11 redacted an archived credential and moved the lead webhook to configuration. `STATUS.md` still requires rotation of the historical n8n key; purging history did not revoke it.
- PRs #13–#21 addressed Designer auth/pricing, deployment, staging, customer links, gates, and closeout.
- PRs #28–#30 corrected estimate isolation/races and connected follow-ups, materials, financial visibility, inspections, and handover controls.
- PR #31 performed forensic simplification/cleanup. PRs #32–#37 delivered APEX 2.0 shell, checklist, calendar, responsive workspace, secure photos, and regression validation. PR #38 rebuilt the public website. PR #39 was closed unmerged.
- Current `STATUS.md` reports passing local verification but open staging, managed recovery, staff/role, HTTPS-origin, pricing, and live accounting acceptance gates. Those are not treated as completed APEX 3.0 capabilities.

## Complete owned-repository screening

The following table records every accessible owned repository and the disposition used to prevent unrelated products from entering APEX 3.0.

| Repository | Screening disposition |
|---|---|
| `apex-operating-system` | Direct candidate — deep audit |
| `apex-3.0` | Destination — foundation audit and integration |
| `sabrathena-final` | Secondary APEX reference pointer — reference only |
| `2G-Energy-Rental`, `2g-hub`, `power-gap-report-website`, `sentinal` | 2G/generator products; no APEX evidence — excluded |
| `Athena`, `athena-trading`, `superathena-trading`, `sabrathena-final` | Athena/SabrAthena product family; only the reserved APEX pointer above is relevant |
| `Nucleus`, `nucleus-next` | Separate Nucleus products; no APEX evidence — excluded |
| `foxglove`, `foxglove-m1-acceptance-20261029`, `foxglove-m1-scheduler-20261029`, `foxglove-m2-live-20261029` | Foxglove and disposable acceptance fixtures; no APEX evidence — excluded |
| `aura`, `aura-v1-commissioning-20261004`, `aura-v1-commissioning-20261007`, `aura-v1-commissioning-repair-20261007` | Aura and synthetic commissioning fixtures; no APEX evidence — excluded |
| `orloom-2.0`, `recall`, `recall-2.0`, `vyne`, `Cinder`, `fresh` | Separate applications; no APEX evidence — excluded |
| `monolith`, `genesis`, `polytrope`, `Trailforge`, `argus`, `forge-agent`, `astra-desk`, `grokbot-dispatch` | Separate platform/agent projects; no APEX evidence — excluded |
| `gl3`, `hallam`, `lupes`, `renzobuilds`, `polymarket-sets-bot` | Unrelated products; no APEX evidence — excluded |
| `ZK17`, `triangle-fire`, `triangle-fire-v2` | Unrelated applications; no APEX evidence — excluded |

## Conclusion

There is one substantive legacy implementation, not a collection of competing current repositories. APEX 3.0 should recover its lifecycle invariants, calculation ledgers, operational controls, and selected tokens while rejecting wholesale framework/schema/deployment inheritance. Detailed classifications are in `asset-reuse-matrix.md`.
