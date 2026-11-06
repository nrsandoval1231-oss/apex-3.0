# APEX 3.0

The unified operating system for Apex Designer Pools.

## Principles
- One integrated product and one deployable application initially.
- Business domains are isolated from presentation and infrastructure.
- Preserve legacy systems as references, not dependencies.
- Deliver complete end-to-end workflows before expanding scope.
- Protect customer data, audit financial changes, and test critical calculations.

## Status
Foundation scaffold. No production workflows or integrations are active.

See `docs/architecture/README.md` and `docs/product/APEX-3.0-MASTER-BLUEPRINT.md` for architectural and product direction. Recovered evidence and reuse decisions are indexed in `docs/audits/legacy-repository-inventory.md`.

## Marketing website

The standalone website is in [website/](website/), imported from saved website commit 92c5f93. It remains separate from the operating-system app and pnpm workspace. To run it: cd website, npm ci, then npm run dev. To validate it: npm run build from website. A shareable Cloudflare review preview is available at https://apex-3-website-preview.nicksandoval201121.workers.dev/. Prototype content and local-only form handling remain documented in website/README.md.
