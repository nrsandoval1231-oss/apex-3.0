# APEX Designer Pools — Design Studio & Material Atelier
**Canonical product vision · Owner-approved direction · 2026-11-11**

> **Design precisely. Build efficiently. Know your costs.**
>
> **Precision behind the scenes. Beautiful decisions up front.**

## Decision record

This document supersedes earlier APEX Design Studio proposals that positioned interactive 3D visualization or photorealistic rendering as the core product. **3D rendering is removed from the roadmap.** Do not compete with VIP3D on visualization. The approved direction is a **precision 2D construction takeoff, bill-of-materials, material optimization, price-book, and cost-plus intelligence engine**, paired with a premium **Material Atelier** customer experience and a distinctive **architectural watercolor** presentation aesthetic.

This is a product-direction lock, not a claim that the software is already implemented. Preserve the existing `/design-studio` source-backed immutable revision and CRM opportunity infrastructure and evolve it incrementally.

## Brand lock — APEX Designer Pools

- Use the **approved APEX Designer Pools division logo**: lion icon + APEX wordmark + **DESIGNER POOLS**. **Do not use the generic APEX parent logo or invent a replacement.** Source the approved production asset from the repository's canonical brand assets; preserve original artwork and proportions.
- Follow the user-supplied APEX Brand Kit & Guidelines: Designer Pools blue **#078CCC**, charcoal **#2B2B2B**, white **#FFFFFF**, off-white **#F5F5F5**, light gray **#D9D9D9**, stone **#6B6B6B**; complementary APEX aqua **#A6D0D0** and gold **#B58C50** only as restrained accents where appropriate.
- Brand typography: **Montserrat** for headings, UI and labels; **Open Sans** for body copy. Elegant editorial italic type can be used sparingly in watercolor/Atelier storytelling without replacing canonical brand typography.
- Signature presentation: warm textured ivory paper, fine black architectural ink lines, translucent aqua watercolor pools, muted botanical washes, natural stone textures, restrained blue branded framing. Sophisticated and tactile, never a generic dashboard or photorealistic 3D rendering.
- The approved reference presentation is the **Anderson Residence / Coastal Collection** watercolor Material Atelier mockup using the APEX Designer Pools blue lion/wordmark. Treat all quantities, dimensions, prices, products and project names in the mockup as **illustrative placeholders**, not verified project data or supplier SKUs.
- Keep brand assets licensed/provenanced. Do not recreate the exact logo with AI. If the reference images are not available in repository, document the approved visual direction and request the exact assets before committing presentation imagery.

## Product structure

### A. Internal Design Studio — construction intelligence

1. **Precision 2D geometry**: import dimensioned PDF plans with verified scale and reference dimensions; provide editable freeform CAD-style lines/arcs/curves and customizable pool templates. Capture pool boundary, depth zones, walls, shell thickness, spa, tanning ledge, benches, steps, decking, elevations, equipment locations and documented routes as information becomes available. A plan image alone must not be treated as reliable construction geometry.
2. **Takeoff engine**: deterministic quantities for excavation, gunite/shotcrete, rebar, plumbing, electrical, tile, coping, decking, finishes, equipment, labor and site allowances. Each calculation retains source geometry/specification, formula, units, assumptions, rounding, revision and evidence.
3. **Construction assemblies**: map geometry to versioned assemblies, engineering specifications, installation methods, labor productivity and waste rules. Support project-specific overrides with approval/audit.
4. **Material BOM**: distinguish net installed quantity, cut quantity, procurement quantity, pack size, ordered quantity, received quantity, installed quantity and leftovers. Include fittings, bends, laps, reinforcement schedules, overdig, equipment, consumables, freight and taxes as appropriate. Never fabricate missing design details.
5. **Waste and purchase optimization**: evaluate actual supplier stock lengths, package sizes, cutting layouts, minimum orders, lead times, offcut reuse and price tradeoffs. Provide a verifiable cut/purchase plan; do not claim global minimum waste without proof or omit safety/engineering constraints.
6. **Supplier price book**: tenant-scoped vendor, SKU, product/assembly, unit, conversion, effective date, quote source, region, delivery, tax, availability, price history and approval state. Separate quoted, catalog, estimated and expired prices.
7. **Cost-plus controls**: separate estimate, committed cost, actual cost, forecast-to-complete, customer reimbursables, exclusions, change orders, fee basis, and contractual markup. Support budget-vs-actual variance and invoice/PO/receipt matching. **QuickBooks remains the accounting authority**; APEX owns operational project workflows. Do not invent fee rules or expose confidential internal costs to clients.
8. **Revision integrity**: immutable approved revisions, clear design/BOM/price snapshot lineage, deterministic recalculation and explicit change impact.

### B. Customer Material Atelier — premium selection experience

- A curated architectural material experience, **not** a construction dashboard or massive e-commerce catalog.
- Homeowner-specific collections and mood boards with genuine supplier material photography, close-up textures, finish details, product provenance, samples, alternatives and availability.
- Coordinated selections for coping, waterline tile, interior finish, decking, accents, lighting and complementary materials.
- Selections map to actual catalog SKUs and construction assemblies; update estimated quantities and customer-visible contractual budget impact where evidence supports it.
- Allow comparison, saved selections, comments, approval and change-order handoff. Customer access is explicitly scoped; never reveal private supplier negotiations, margins or unrelated tenants' information.
- Customer deliverable: beautiful **architectural watercolor** design board with curated material swatches, project narrative, approved selections and optionally a simplified, contract-appropriate budget. Detailed internal BOM and cost sheets remain internal by default.
- The watercolor is generated **from canonical validated 2D geometry** through deterministic SVG/Canvas/vector and licensed paper/material textures. Decorative AI-generated watercolor elements may be optional, but must never change measurable geometry. Label illustrative landscaping, perspectives and conceptual visuals.

## Quantity confidence and commercial truth

Every line item must be labeled:
- **Calculated** — directly from complete validated geometry.
- **Specified** — from documented assemblies/engineering requirements.
- **Allowance** — estimated because essential detail is missing.

Show missing-input requirements and confidence/assumption provenance. A preliminary drawing must never be represented as a stamped engineering document or construction-ready BOM. Geometry and cut-plan tests must use independent reference examples and explicit tolerances. No fake live supplier pricing, real project measurements, or customer contract totals.

## Technical architecture

Preserve the existing modular monolith and locked stack: Next.js/React, framework-independent TypeScript domain rules, PostgreSQL/Drizzle, Better Auth, Cloudflare Workers/OpenNext, R2 when available, Tailwind/shadcn/Radix. No new services, event bus, autonomous agent framework or GitHub Actions without owner approval.

Suggested modules:
- `packages/domain`: canonical 2D geometry and construction assemblies, deterministic quantity/calculation engine, unit conversions, BOM and optimization rules.
- `packages/database`: tenant-scoped design versions, geometry snapshots, assembly catalogs, supplier price versions, takeoff runs, material selections, procurement/actual-cost links and audit records.
- `apps/web`: canvas-first internal 2D editor, BOM and cost review, contextual tools; separate premium customer-facing Material Atelier and watercolor presentation.
- `packages/integrations`: bounded supplier/QuickBooks adapters only after actual provider contracts and credentials are available.

Never calculate quantity or cost from pixels of a watercolor rendering. Ensure revision-specific BOM and estimate snapshots are reproducible and distinguish draft from approved data.

## Phased implementation — controlled PRs

**Phase 0 — Gap audit and architecture.** Inspect current Design Studio, CRM, revision schema, brand asset manifest, migration chain and authorization. Publish migration-safe ADR and acceptance fixtures. Do not replace existing data.

**Phase 1 — 2D measurement foundation.** Dimensioned PDF plan import with calibrated scale and verification; freeform drawing and templates; geometry validation; revisions; unit tests and browser acceptance.

**Phase 2 — Deterministic takeoffs.** Implement validated geometry quantities and versioned assembly definitions, traceable formulas, units, confidence labels, missing-input gates and independent reference cases.

**Phase 3 — BOM and purchasing.** Supplier package conversions, cut/stock optimization, leftover tracking, material list export and auditable purchase plans. Prioritize rebar, coping, tile, pipe and decking where inputs are sufficiently specified.

**Phase 4 — Price book and cost-plus.** Versioned supplier prices, quote freshness, committed/actual/forecast costs, contractual fee rules, change impacts and QuickBooks-compatible reconciliation boundaries.

**Phase 5 — Material Atelier.** Branded collections, verified supplier material imagery, selection/approval flow, client-safe budget impact and permanent design record.

**Phase 6 — Signature watercolor presentation.** Geometry-preserving architectural watercolor renderer, brand-aligned customer boards, print/PDF export and approved visual QA. This is the *presentation* priority, not 3D.

Parallelize independent work where practical but maintain controlled PRs and independent Astra reviews at geometry, security, financial and release gates. Keep existing tests, migrations, auth and live features intact. No unauthorized deployment, external publishing, purchasing or spending.

## Acceptance gates

1. Draw/import a dimensioned pool, validate geometry, save/reload and preserve exact dimensions.
2. Generate deterministic area/perimeter/volume quantities with independently verified reference cases; refuse unsupported precision.
3. Produce traceable BOM line items with units, assemblies, source evidence and confidence labels.
4. Convert BOM to real supplier pack quantities; provide inspectable cut plans and waste calculations.
5. Reprice a material selection using an effective-dated price-book record and show estimate/fee impact without altering approved history.
6. Enforce tenant isolation and client-vs-internal cost permissions.
7. Present a curated **APEX Designer Pools** Material Atelier with approved logo, correct palette and elegant watercolor aesthetic, with geometry unchanged.
8. Preserve CRM opportunity linkage, revision immutability, migration safety, accessibility and existing operations.

## Success measure

APEX can turn a real pool plan into a **traceable, accurate construction takeoff**, minimize avoidable material waste, forecast and reconcile **cost-plus** economics, and give homeowners an exceptional **Material Atelier** experience without building a competing 3D visualization product.
