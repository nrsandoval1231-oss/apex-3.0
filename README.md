# APEX 3.0

The unified operating system for Apex Designer Pools.

## Principles
- One integrated product and one deployable application initially.
- Business domains are isolated from presentation and infrastructure.
- Preserve legacy systems as references, not dependencies.
- Deliver complete end-to-end workflows before expanding scope.
- Protect customer data, audit financial changes, and test critical calculations.

## Status
Persisted commercial and project operations foundation: public website inquiries create tenant-scoped Leads in Opportunities, with contact details, attribution, explicit consent, owner, qualification, stage, follow-up, consultation date, notes, and retained activity. Today includes commercial priorities alongside projects, tasks, and milestones. Intake never creates a construction Project. PostgreSQL is required; application routes never load demonstration fixtures. Production Cloudflare deployment and live Hyperdrive validation remain outstanding.

The public APEX website is served at `/`, with division pages at `/designer-pools`, `/concrete-coating`, and `/design-renovation`. Team members enter the private operations workspace at `/today`. The website uses locally hosted, commercially licensed stock photography; `apps/web/assets/image-manifest.json` centralizes image variants, sources, licenses, and replacement keys. Retained license evidence and original logo provenance are alongside it. The inspiration gallery explicitly identifies stock imagery.

See `docs/architecture/README.md` and `docs/product/APEX-3.0-MASTER-BLUEPRINT.md` for architectural and product direction. Recovered evidence and reuse decisions are indexed in `docs/audits/legacy-repository-inventory.md`.


## Local development

Use Node 22+ (required by the Cloudflare Wrangler tooling) and the pinned pnpm 9.15.4 through Corepack. Validation used Node 24.22.1. Start disposable PostgreSQL with `docker compose up -d`, then:

```sh
corepack pnpm install --frozen-lockfile
export DATABASE_URL='postgres://apex:apex_local_only@127.0.0.1:5432/apex_dev'
export BETTER_AUTH_URL='http://127.0.0.1:3100'
export APEX_INQUIRY_TENANT_ID='11111111-1111-4111-8111-111111111111'
export BETTER_AUTH_SECRET="$(openssl rand -hex 32)"
corepack pnpm --filter @apex/web db:migrate
APEX_ALLOW_DEV_FIXTURES=1 corepack pnpm --filter @apex/web db:seed
corepack pnpm --filter @apex/web dev --hostname 127.0.0.1 --port 3100
```

The seed is opt-in and loopback-only. Local fixture sign-in: `manager@apex.local` / `Apex-local-2026!`. It creates two isolated workspaces for authorization testing; no projects/tasks are preloaded. Production account/workspace provisioning is an administrator operation; public signup is disabled. See [database instructions](packages/database/README.md) for schema and role policy.

Public intake fails closed without a valid, existing `APEX_INQUIRY_TENANT_ID`; configure it server-side for the intended development workspace (including Worker variables). Callers cannot choose a workspace. Admins/managers manage CRM; members receive no CRM records. The public receipt exposes no customer or lead identifiers. Website forms retain first-touch landing page, campaign parameters and referrer within the browser session. Submission retries retain the same receipt; original inquiry evidence remains separate from editable lead details. No SMS, email, advertising, or accounting action is performed.

## Validation and Cloudflare

With the same local database environment exported, run `bash scripts/ci.sh`. Run `corepack pnpm --filter @apex/web test:e2e` after installing Playwright Chromium. To use a system Chromium, set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/usr/bin/chromium`. Browser acceptance builds and starts the app on port 3100; stop other servers there first. Browser fixtures must be explicitly seeded before this command.

Public website acceptance runs with `corepack pnpm --filter @apex/web test:marketing` after installing Playwright Chromium and Firefox. The system Chromium variable above is supported. Set `PLAYWRIGHT_WEBKIT=1` to include WebKit when its runtime is installed. The suite builds and starts the production app, or reuses an existing server with `PLAYWRIGHT_REUSE_SERVER=1`. With a production server running on port 3100, `corepack pnpm --filter @apex/web test:performance` audits the parent and three division pages on mobile and desktop and records results in `apps/web/tests/verification/lighthouse.json`.

`corepack pnpm --filter @apex/web build:worker` generates the OpenNext Cloudflare Worker. `preview:worker` runs it locally. To reproduce the Worker acceptance and screenshots, set local `BETTER_AUTH_URL=http://127.0.0.1:3102` and a generated secret in ignored `apps/web/.dev.vars`, start `wrangler dev --local --port 3102` from `apps/web` with `DATABASE_URL` unset, then run `APEX_ALLOW_DEV_FIXTURES=1 corepack pnpm --filter @apex/web test:worker` (set the system Chromium variable if needed). This opt-in test uses the seeded outsider workspace and archives only its previous named smoke fixture. Before a controlled deployment, replace the placeholder Hyperdrive ID in `apps/web/wrangler.jsonc`, configure `BETTER_AUTH_URL` to the HTTPS deployment origin and set `BETTER_AUTH_SECRET` using Wrangler secrets. The production Worker uses `HYPERDRIVE`; do not configure a direct `DATABASE_URL` there. No deployment runs automatically. Live Hyperdrive, secure session cookies, and Sentry must be verified before production use.

This slice supports one workspace membership per user, UTC daily-priority boundaries, date-only deadlines, and the latest 100 activity entries. It does not include account administration, multi-user realtime subscriptions, timed scheduling, or external integrations. Changes synchronize across views and browser tabs in the same session; other users refresh or refocus to load changes.
