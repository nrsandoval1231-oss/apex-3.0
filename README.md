# APEX 3.0

The unified operating system for Apex Designer Pools.

## Principles
- One integrated product and one deployable application initially.
- Business domains are isolated from presentation and infrastructure.
- Preserve legacy systems as references, not dependencies.
- Deliver complete end-to-end workflows before expanding scope.
- Protect customer data, audit financial changes, and test critical calculations.

## Status
The branded demonstration shell is implemented. A separate saved workspace at `/workspace` provides Better Auth staff sign-in, PostgreSQL customer/property/lead intake, follow-ups, qualification, immutable manual proposal versions and project creation from recorded external acceptance. The original `/`, Opportunities, Projects and Calendar screens remain explicitly fictional demonstrations.

This is a local implementation candidate, not a production release. Cloudflare/OpenNext/Hyperdrive runtime verification, backup/restore validation, production monitoring and infrastructure configuration remain release gates. No customer records or live accounting, messaging, signing or payment integrations are included.

## Local saved workspace

Use Node 20.9+ and the pinned pnpm 9.15.4 via Corepack. Set `DATABASE_URL`, `BETTER_AUTH_URL` (the exact local origin), and a random `BETTER_AUTH_SECRET` of at least 32 characters in the execution environment; see `.env.example`. Scripts read environment variables and do not load a root `.env` automatically.

1. `pnpm install --frozen-lockfile`
2. `pnpm --filter @apex/database migrate` against a new local PostgreSQL database.
3. Provision staff through `pnpm --filter @apex/web exec node --import tsx scripts/provision-staff.ts`, supplying `APEX_STAFF_EMAIL`, `APEX_STAFF_NAME`, `APEX_STAFF_PASSWORD` (14–128 characters) and `APEX_STAFF_ROLE` through a secret manager or local untracked environment. No public registration or default credentials exist.
4. `pnpm dev`, then open `/sign-in`. Start with synthetic records until release gates pass.

Owner and office roles can access the company pipeline and record existing customer acceptance. Sales can access only customers they created, qualify leads, record manual proposal versions and schedule follow-ups. Field users and accounts without an active staff role have no pipeline access. This is one company workspace; customer portal access is not implemented.

Every business mutation is authorized server-side and atomically records the actor and reason. Retry identifiers, unique constraints and PostgreSQL locks prevent duplicate intake, qualification and project creation. A project requires the current issued proposal version and an owner/office user recording a dated signed-acceptance reference. Recording evidence does not execute a contract, deliver a proposal, independently verify a signature or imply a payment. Contract terms, allowances and commissions remain outside this slice.

## Validation

Create a separate disposable database for `TEST_DATABASE_URL` and migrate it by running the migration command with `DATABASE_URL` pointed at that database. `bash scripts/ci.sh` requires it and runs the frozen install, typecheck, all unit/PostgreSQL integration tests, production build and existing documentation guard. Direct `pnpm test` skips integration tests if `TEST_DATABASE_URL` is absent; that is not full CI.

For browser acceptance, set `DATABASE_URL` to that same migrated disposable database, `BETTER_AUTH_URL=http://127.0.0.1:3100` and a synthetic random auth secret, then run `pnpm --filter @apex/web test:e2e --workers=4`. The pipeline browser test provisions random synthetic staff accounts and records. Optional `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` selects an installed Chromium. No production/customer-data migration or deployment is performed by these commands.

`pnpm --filter @apex/web test:e2e --project=http --workers=1` runs the actual Next.js HTTP boundary checks without launching a browser. It checks authentication, persisted transitions, request-origin/size validation, retry behavior, sign-out and renewal cookies. It supplements desktop/mobile browser acceptance and cannot establish rendered UI correctness.

See `docs/architecture/README.md` and `docs/product/APEX-3.0-MASTER-BLUEPRINT.md` for architectural and product direction. Recovered evidence and reuse decisions are indexed in `docs/audits/legacy-repository-inventory.md`.

## Marketing website

The standalone website is in [website/](website/), imported from saved website commit 92c5f93. It remains separate from the operating-system app and pnpm workspace. To run it: cd website, npm ci, then npm run dev. To validate it: npm run build from website. A shareable Cloudflare review preview is available at https://apex-3-website-preview.nicksandoval201121.workers.dev/. Prototype content and local-only form handling remain documented in website/README.md.

