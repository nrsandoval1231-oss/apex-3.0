# Product blueprint and unified growth direction

The authoritative recovered specification is [APEX-3.0-MASTER-BLUEPRINT.md](./APEX-3.0-MASTER-BLUEPRINT.md). The master remains authoritative for lifecycle and security invariants; the dated growth vision below supplements it. Approved brand decisions in ADR-0001 govern current brand execution.

# APEX 3.0 — Unified Business, Revenue & Creative Vision

**Status:** Owner-directed product vision, 2026-11-10. This document captures the intended direction; it does **not** assert that described modules are implemented, authorize production deployment, advertising spend, customer communications, or external account connections.  
**Scope:** APEX parent brand and three operating divisions: **Designer Pools**, **Concrete Coating**, **Design & Renovation**.  
**Relationship:** Supplements `docs/product/APEX-3.0-MASTER-BLUEPRINT.md`; its lifecycle invariants, financial authority, security, and canonical modular-monolith architecture remain binding. Existing brand assets and approved site references govern exact visual execution.

## 1. North star

**One APEX operating system, three specialties, one customer relationship, one commercial and operational truth.**

APEX should capture demand, qualify opportunities, close business, coordinate execution, retain evidence, create approved marketing assets from completed work, and learn which activities generate profitable contracts. Sophisticated infrastructure stays behind a simple, premium interface.

**Operating loop:** Demand → Lead → Qualification / follow-up → Design / Estimate → Issued Proposal → Explicit acceptance → Job + Project → Delivery / closeout → Permissioned project media / reviews / referrals → New demand.

- Capture once; calculate once; approve once; preserve identity, provenance and history.
- No construction Project from a mere inquiry. Acceptance of the exact issued proposal version is the authoritative transition.
- One canonical customer/property identity may have opportunities and work across multiple divisions; do not silently merge uncertain matches.
- Preserve the existing public site and private OS as one deployable Next.js application.
- Prioritize real end-to-end workflows and measurable conversion over dashboards, decorative metrics, and premature complexity.

## 2. The three-division growth model

| Division | Demand angle | Primary content | Commercial conversion |
| --- | --- | --- | --- |
| Designer Pools | Aspirational outdoor living, family memories, West Texas modern resort | Cinematic architecture, family storytelling, blueprint-to-reality, construction craftsmanship | Qualified design consultation → scope / estimate / proposal |
| Concrete Coating | Beautiful, durable surface transformations | Authentic before/after, surface preparation, material details, residential/commercial applications | Qualified quote request → site assessment / proposal |
| Design & Renovation | Transforming how people live in their spaces | Room transformations, architectural concepts, finishes, design process | Qualified renovation consultation → scope / proposal |

Division-specific creative, landing pages, qualification questions, and conversion metrics; shared identity, attribution, follow-up system, customer history, approvals, and reporting. Cross-sell only when relevant and consent-compliant.

**Channels:** Facebook/Meta paid and organic, Instagram posts/carousels/Reels, Google Search and local, SEO, APEX website, customer referrals, builder/realtor/trade partners, and permissioned lead reactivation. Meta and Instagram are distinct channel labels for creative and attribution, while respecting platform reporting boundaries.

**Optimization:** Source → inquiry → qualified lead → consultation → proposal → signed contract → attributable gross profit (only when authoritative pricing and cost data exist). Never equate reach, likes, ad duration, or clicks with revenue. Never fabricate ROI or financial actuals. Budget changes require explicit approval.

## 3. APEX OS experience

**Navigation:** Today · Opportunities · Projects · Calendar · More; Marketing Studio available as a clearly named destination when shipped. Compact desktop top navigation and mobile bottom navigation; no permanent left sidebar. Keep evidence, process logs, and configuration out of primary views.

**Today:** New inquiries needing action, overdue follow-ups, unassigned opportunities, upcoming consultations, stalled proposals, alongside current project tasks, milestones and blockers. Each item has a clear owner and next action. Failures and unknowns must not masquerade as all-clear.

**Opportunities:** Persistent Lead distinct from Customer/Property and Project. Division, source/channel, UTM/campaign identifiers, landing page, consent and provenance, contact details, qualification, stage, owner, next action, notes, history, deduplication and idempotent intake. Server-side tenant and role authorization on all reads/writes. Explicit promotion through approved commercial stages.

**Projects:** Continue existing persistent project, task, milestone, customer and calendar foundation. Extend construction, estimating, proposals, finance and warranty only through complete, independently verified slices. QuickBooks remains accounting authority.

## 4. Marketing Studio — the in-house creative agency

**Product promise:** **Same brand. Different story. Every time.**

Marketing Studio is a first-class capability **inside APEX OS**, not another independent app. APEX/PostgreSQL is the authority for content plans, asset metadata, division, creative brief, approval status, schedules, publishing receipts, campaign links, and results. Cloudflare R2 stores original/approved/generated assets privately. Existing self-hosted n8n orchestrates bounded work; it is not the system of record.

**User-facing workflow:**
1. Choose division, campaign goal, audience and approved asset pool.
2. Review AI-assisted original creative concepts and caption/overlay variations.
3. Generate branded image posts, carousels, and eventually Reels.
4. Inspect visual previews, edit copy, regenerate individual elements, approve/reject.
5. Schedule approved assets for Instagram and Facebook.
6. Verify platform publication receipts and collect available engagement/attribution.
7. Relate attributable inquiries and signed business back to the campaign without overclaiming causality.

**Creative inputs:** Approved APEX logo/brand kit, division-specific colors, licensed assets, permissioned real project media, design concepts, past posts, approved copy and content research. No third-party copyrighted imagery or competitor ads republished as APEX originals.

**Brand system:** Official APEX lion + APEX wordmark, tagline **APEX GETS IT DONE.™**; parent charcoal/white; division accents **Designer Pools blue #078CCC**, **Concrete Coating gold #B58C50**, **Design & Renovation aqua #A6D0D0**; Montserrat headlines/UI and Open Sans body. Follow the supplied approved brand kit and logo source files rather than approximating logos. Use authentic West Texas architectural context: limestone, timber/steel, dramatic skies, fire/water interplay, shade and wind-aware outdoor living. Creative ambition may draw inspiration from premium architectural firms, including Foxterra's visual approach, but never imply affiliation or copy their work.

**Signature Designer Pools platform:** **“Build the Backyard. Create the Memories.”** Supporting emotional storytelling such as “More Than a Backyard,” childhood memories, family gatherings and shared experiences. Pair with dramatic modern-ranch and resort-style design concepts. Balance aspirational visuals with actual craftsmanship and real project proof. AI-generated concepts must be clearly distinguished from completed APEX projects.

**Content rotation, initial target:** Three APEX posts total per week (not three per division) while validating quality and performance; expand by division only when justified.
- Monday: aspiration / architectural dream.
- Wednesday: emotion / lifestyle.
- Friday: transformation / craft / design process.
- Rotate architectural style, composition, camera angle, people, light/time of day, featured materials, emotional hook, format, and division.
- Avoid identical headlines within 90 days, near-identical compositions within 30 days, consecutive identical story categories, and more than two consecutive dusk/night visuals. These are adjustable creative-policy defaults, not immutable business rules.
- Preserve a consistent premium visual identity while avoiding endless sunset/fire-pit repeats.

**Competitor-informed research:** Study publicly accessible Meta ad library signals, including Anthony & Sylvan and other relevant pools/coatings/renovation advertisers, for creative patterns, format, hooks and ad longevity. Record source/date and uncertainty; ad duration is not proof of profitability. Produce original APEX concepts. Foxterra is **design inspiration, not a proposed partner**.

**Governance:** Human approval before publishing in initial releases; no automatic live ad spend or budget changes. Consent, image rights, truthful project claims, platform permissions and failure/retry receipts are required. Never send real customer messages or publish unapproved content. Protect Meta credentials and private media; use bounded, expiring delivery URLs where required.

## 5. Architecture and integration boundaries

Keep the locked modular monolith: Next.js/React, Cloudflare Workers/OpenNext, Hyperdrive/PostgreSQL/Drizzle, Better Auth, R2. No new microservices, Redis, queue or agent framework without demonstrated need. n8n is an external orchestrator with idempotent, authenticated, least-privilege commands and visible run receipts.

**APEX OS owns:** leads, customers, opportunities, campaign definitions, brand rules, assets, creative briefs, content versions, approvals, schedules, publish intent, receipts, reporting.

**n8n executes:** scheduled research, brief generation, rendering, bounded quality checks, approval notifications, approved publication attempts, metrics retrieval. Store execution IDs and errors in APEX; do not hide business state inside n8n.

**Meta Graph API:** use official permitted publishing surfaces and professional-account prerequisites. Separate organic publishing from paid campaign management; neither is automatically enabled by a successful creative render. Respect rate limits, retries, duplicate-publish prevention, and explicit receipts.

## 6. Delivery sequence and gates

**Slice A — Revenue foundation:** Audit current main and merged CRM implementation before building; durable three-division Leads/Opportunities; attribution, consent, dedup/idempotency, owner and next action; website intake → Opportunities → Today; real PostgreSQL, tenant/role, browser tests. No premature Job creation.

**Slice B — Marketing Studio foundation:** Brand/asset library with provenance and rights, content calendar, brief/post drafts, preview, versioning, creative-history rotation, approvals. Generate a batch of 12 distinct monthly concepts across divisions. No live publishing.

**Slice C — Creative production:** n8n workflows for original copy, branded static images/carousels, render/QA and review; later Reels with approved footage. Make individual outputs replaceable and retry-safe.

**Slice D — Approved publishing:** Instagram and Facebook integration, verified identities/permissions, scheduled publish with explicit approval, idempotency, failure handling and provider receipts. Never silently auto-post.

**Slice E — Revenue intelligence:** UTM/campaign lineage into CRM, qualified-lead and signed-contract outcomes, financial truth only from verified authorities, division/channel reporting and controlled experimentation.

**Slice F — Project-to-content loop:** Completed projects may nominate approved images and customer stories for marketing, contingent on explicit rights/consent and human review.

**Release gates:** exact-commit review, local CI with disposable PostgreSQL, migration verification, desktop/mobile browser acceptance, live staging identity and persistence smoke, tenant isolation, secrets check, and no production deployment without separate authorization.

## 7. Explicit non-goals for the first slices

No full autonomous marketing agent, no automatic ad spend, no direct scraping that violates platform access rules, no invented testimonials or fabricated project photos, no real customer messaging without consent and approved provider integration, no replacement of QuickBooks authority, no redesign of the existing public website merely to launch CRM, no decorative dashboard in place of real records.

## 8. Success measures

- Percentage of inquiries captured with source, division and consent provenance.
- Time to first human action and overdue follow-up rate.
- Qualified lead → consultation → proposal → signed-contract conversion by division.
- Cost per qualified lead / contract when spend data are verified.
- Approved creative throughput, approval time, publication success and retry/duplicate rate.
- Creative diversity (repeat detection), factual/rights compliance and original-brand consistency.
- Attributable gross profit only with verified costs and properly scoped attribution.

**Immediate next decision:** Complete the authenticated three-division lead-to-Today slice, then build Marketing Studio's approval-first content factory. This document is the durable vision; each implementation requires its own scoped PR and verification.
