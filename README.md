# APEX 3.0

The unified operating system for Apex Designer Pools: one Next.js modular monolith that serves the public website and the private staff workspace, backed by PostgreSQL and packaged for Cloudflare Workers.

Project rules for contributors and agents are in [AGENTS.md](AGENTS.md). Architecture is in [docs/architecture/README.md](docs/architecture/README.md); product direction is in [docs/product/APEX-3.0-MASTER-BLUEPRINT.md](docs/product/APEX-3.0-MASTER-BLUEPRINT.md).

## Feature freeze and scope drift

Between 5 and 25 November 2026 the build drifted. The agreed order was the app shell, then sign-in, then customer and property records, then lead intake. Instead, Marketing Studio, Design Studio, calendar, tasks, projects, n8n automation and repeated hardening passes all landed before any of it ran in production. The code is well tested, but none of it has reached a real customer.

**Scope is frozen** (owner decision, 26 November 2026) until the core path runs on Cloudflare staging and one real Apex customer has used it: public inquiry → lead/customer/property → opportunity → proposal → customer review. Until then, only fixes on that path and staging readiness are in scope (live Hyperdrive and R2, secure production cookies, Sentry, deploy and rollback). The full rule is in [AGENTS.md](AGENTS.md).

Guard rails:

- **Scope guard in CI.** `scripts/check-scope.mjs` runs in `scripts/ci.sh` and fails the run when a branch adds a page, layout or API route under `apps/web/app`, a workspace app or package, a dependency in any `package.json`, a file under `automation/`, or any added or changed file under `.github/`. Fixes, tests, version bumps and deletions pass. An owner-approved exception is `APEX_SCOPE_APPROVED="<reason>" bash scripts/ci.sh`; the reason is printed in the CI output so it can be quoted in the PR.
- **The rule itself.** AGENTS.md forbids agents from setting `APEX_SCOPE_APPROVED` or weakening the scope or documentation guards without the owner's explicit approval.
- **The PR rule.** Under AGENTS.md, every PR description must state which core-path step it advances. If the answer is "none", it doesn't merge during the freeze.

## Status

Locally verified with PostgreSQL, Better Auth sessions and an OpenNext Worker build. **Not yet deployed:** live Cloudflare Hyperdrive and R2, secure production cookies and Sentry error delivery must be proven before production use, and `apps/web/wrangler.jsonc` still holds placeholder Hyperdrive and R2 IDs.

### What works

| Area | Route | Behavior |
|---|---|---|
| Public website | `/`, `/designer-pools`, `/concrete-coating`, `/design-renovation`, `/inspiration`, `/company`, `/contact`, `/image-credits` | Locally hosted, licensed stock photography (`apps/web/assets/image-manifest.json` records variants, sources, licenses and replacement keys). The inspiration gallery labels stock imagery. |
| Inquiry intake | `POST /api/inquiries` | Turnstile-protected form (with an optional project address) creates a tenant-scoped lead with attribution (first-touch landing page, campaign parameters, referrer), consent and an immutable inquiry record. Retries return the same receipt. Never creates a construction project. The public receipt exposes no identifiers. |
| Today | `/today` | Daily priorities across projects, tasks, milestones, commercial follow-ups and marketing review, using the viewer's local calendar date. |
| Projects, Tasks, Calendar | `/projects`, `/tasks`, `/calendar` | Persisted projects, tasks and milestones with assignment, date-only deadlines, activity history and Calendar deep links. Task status changes are rejected (409) when made from a stale view. |
| Opportunities (CRM) | `/opportunities` | Leads with owner, qualification, stage, follow-up, consultation date, notes and retained activity. Each opportunity can link one of its customer's properties (project sites); the same address on another customer is flagged as a possible duplicate, never merged. Admins and managers only. The workspace snapshot carries only the open pipeline (not won or lost, newest 500) for Today and the Active and New views; All opportunities searches every lead on the server, 50 at a time with "Load more", and a closed lead's page loads it directly. |
| Proposal Studio | `/proposal-studio`, `/api/estimates`, `/proposal-review/[token]` | Staff (manager or administrator) build a priced estimate with forms: one saved, versioned working estimate per opportunity (`GET /api/estimates?opportunityId=`, `PUT /api/estimates` with the version last seen; a stale save is a 409). Line totals, the builder fee and the customer total are always derived on the server from quantity and unit price, never accepted from the client. A proposal is generated from the saved estimate version (`estimate: {id, version}`; the manual source records remain for the API only) and freezes it, so later estimate edits never change an issued version. Five confirmations (measurements, quantities, prices, fee terms, materials) mark the matching sources verified; the server clears any confirmation whose covered content changed unless that very save re-confirms it, and records who confirmed it and when; a source is verified only while that evidence matches the content. A generation request that names neither the estimate nor manual records is refused (409) while a saved estimate exists. An incomplete estimate still produces a preliminary proposal; contract-ready generation is refused with the list of what is missing. An estimate whose customer total exceeds $21,474,836.47 (the 32-bit contract limit) is refused at save. A revision that would remove the price from the current version is refused with the reasons. Generates versioned proposals from authorized opportunities, freezing the linked property as the project site (without one a proposal stays preliminary), renders a seven-section PDF/HTML stored in private object storage, and runs a draft → internal review → approved → shared workflow. Customers review the exact version through an expiring, revocable private link and can accept, request revisions or decline. Staff can issue a new link for the same version after revoking one. The database enforces immutable versions and artifacts, and legal status transitions. |
| Contracts, jobs and billing | Proposal Studio, `/projects/[id]`, `/api/contracts`, `/api/change-orders`, `/api/billing`, `/api/jobs` | An accepted, approved proposal version becomes a contract pinned to its exact content hash and server-computed total. Staff record the customer's acceptance (click, e-sign or wet-ink evidence), which executes the contract and creates exactly one job and project in the same transaction. A billing schedule (deposit, progress, final) allocates the contract total to the cent; eligibility follows contract execution, project milestones and substantial completion. After execution, scope changes only through change orders, which another manager or administrator approves before customer acceptance; an administrator may approve their own change order, which is recorded as an administrator self-approval, while a manager never can. Invoice status is never set locally: it comes from QuickBooks receipts (insert-only evidence), and requests are queued while QuickBooks is not connected. Proposal approval by a manager requires a reviewer other than the submitter or version creator; an administrator may approve their own proposal, which is recorded on the approval event. |
| Marketing Studio | `/marketing-studio` | Campaigns, drafts, immutable revisions, exact-artwork approvals by someone other than the revision's author, scheduling and workflow reporting, with provenance, rights and consent metadata. Local tools render labeled SVG concepts and reel storyboards; nothing is published. |
| Design Studio | `/design-studio` | Source-backed pre-contract design revisions and supplied, unverified measurements. |
| Automation contract | `POST /api/automation/jobs` | Signed (HMAC) enqueue, claim, heartbeat and complete with durable jobs, leases and receipts. See [scripts/README.md](scripts/README.md). |

### Not built yet

- External publishing and performance metrics, media uploads and remote delivery, live n8n workflows (the seven exports in `automation/n8n/` are inactive contract templates).
- The live QuickBooks adapter (an accounting port and a fake adapter exist; `APEX_ACCOUNTING_MODE=fake` enables the fake for development), e-signature provider integration, procurement, closeout and warranty. A customer's proposal acknowledgment is a review receipt; only an executed contract establishes the job.
- Account administration UI (provisioning is a CLI operation; public signup is disabled), 2FA enrollment screen, multi-user realtime updates, browser-side Sentry capture, source maps and tracing, and a scheduler for maintenance jobs.

### Access rules

- Tenant (workspace) is always derived from the signed-in user's single membership; callers can never choose it.
- **Admins and managers** manage CRM, proposals, marketing, design, customers, projects and milestones.
- **Members** change only tasks assigned to them, cannot reassign tasks, and own every task they create. They see projects, milestones, all tasks and only the customers linked to projects, and receive no CRM records.
- **Separation of duties:** nobody approves a marketing revision they wrote; another manager or admin must approve it (anyone may send it back). The one exception: a workspace admin (the owner) may approve their own revision by choosing "Approve as owner exception", which is recorded on the approval (`self_approved`) and its event. Managers never approve their own work. The API enforces these rules and a database trigger (migration 0011) rejects anything else.
- State-changing requests are refused (503) unless `BETTER_AUTH_URL` is set, and must come from that exact origin.

## Repository layout

| Path | Contents |
|---|---|
| `apps/web` | Next.js App Router app: pages, route handlers (`app/api`), server modules (`lib/server`), components, tests |
| `packages/domain` | Framework-independent business rules (proposal money and workflow, commercial, geometry, lifecycle) |
| `packages/database` | Drizzle schema, two migration ledgers (`migrations/`, `proposal-migrations/`), migrate, seed and provisioning scripts |
| `scripts` | Local CI (`ci.sh`) and its support/self-tests, docs and scope guards, staging preparation, local automation runner |
| `automation/n8n` | Inactive n8n workflow exports |
| `docs` | The canonical product blueprint, plus historical audits and decisions (baseline reference, not a task list) |

## Local development

### Prerequisites

- Node 22+ and pnpm 9.15.4 via Corepack.
- PostgreSQL. `docker compose up -d` starts a disposable PostgreSQL 17 (`compose.yaml`); PostgreSQL 16 also works.
- **Database privileges.** The compose image connects as a superuser, which satisfies everything below. With your own server:
  - Migrations create three `NOLOGIN` operator roles (`apex_automation_receipt_purger`, `apex_artifact_offloader`, `apex_crm_redactor`), so the migrating principal needs `CREATEROLE`, or an administrator must create those roles first.
  - Migration 0006 adds the `estimates` table. If the application connects as a role other than the table owner (for example the Hyperdrive role), run `GRANT SELECT, INSERT, UPDATE, DELETE ON estimates TO <runtime role>` after migrating (the owner's rule: `apex_app` gets SELECT, INSERT, UPDATE and DELETE on every new table). Apply migration 0006 and this grant before deploying the application code that uses `estimates`.
  - Vitest integration tests need a **superuser**: their cleanup deliberately bypasses the immutable-evidence triggers and they exercise role membership checks. Only ever run them against a disposable database.
  - `scripts/ci.sh` also needs `CREATEDB` to create and drop its `apex_ci_*` scratch databases.

### Run the app

```sh
docker compose up -d
corepack pnpm install --frozen-lockfile
export DATABASE_URL='postgres://apex:apex_local_only@127.0.0.1:5432/apex_dev'
export BETTER_AUTH_URL='http://127.0.0.1:3100'
export APEX_INQUIRY_TENANT_ID='11111111-1111-4111-8111-111111111111'
export BETTER_AUTH_SECRET="$(openssl rand -hex 32)"
export PROPOSAL_SHARE_SECRET="$(openssl rand -hex 32)"
# Cloudflare's published always-pass Turnstile test keys. They are refused unless
# BETTER_AUTH_URL is a plain-http loopback origin.
export NEXT_PUBLIC_TURNSTILE_SITE_KEY='1x00000000000000000000AA'
export TURNSTILE_SECRET_KEY='1x0000000000000000000000000000000AA'
corepack pnpm --filter @apex/web db:migrate
APEX_ALLOW_DEV_FIXTURES=1 corepack pnpm --filter @apex/web db:seed
corepack pnpm --filter @apex/web dev --hostname 127.0.0.1 --port 3100
```

Sign in at `/today` with `manager@apex.local` / `Apex-local-2026!` (also `admin@`, `member@` and `outsider@apex.local`). The seed is opt-in and loopback-only; it creates two isolated workspaces for authorization testing and preloads no projects or tasks.

`next dev` reads env files from `apps/web`: copy the root [.env.example](.env.example) (the only template) to `apps/web/.env.local` if you prefer a file. Migrations, seeding and tests read only the process environment.

### Configuration

| Variable | Required for | Notes |
|---|---|---|
| `DATABASE_URL` | Local runs, migrations, tests | Never set on the Worker; the Worker always uses the `HYPERDRIVE` binding. |
| `BETTER_AUTH_URL` | Everything that changes state | Exact public origin; origin checks fail closed (503) without it. Must be https; plain http is refused (503) unless the host is loopback. |
| `BETTER_AUTH_SECRET` | Sessions, inquiry intake | At least 32 random characters. Also keys the inquiry rate-limit fingerprints (keyed HMAC of the client IP, IPv6 bucketed per /64); rotating it resets those buckets. Intake returns 503 without it. |
| `PROPOSAL_SHARE_SECRET` | Sharing proposals | At least 32 characters, distinct from `BETTER_AUTH_SECRET`; sharing fails closed without it. |
| `APEX_INQUIRY_TENANT_ID` | Public intake | UUID of a provisioned workspace. |
| `TURNSTILE_SECRET_KEY` / `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | Public intake | The site key is compiled in at build time; without it the form shows a phone fallback. Intake fails closed without the secret, and test secrets are refused outside loopback. |
| `APEX_ARTIFACT_STORAGE_DIR` | Proposal artifacts outside the Worker | Directory standing in for R2. Without it, `next dev` uses the simulated `ARTIFACTS` bucket and `next start` fails closed (503). The Worker uses only its `ARTIFACTS` binding. |
| `APEX_AUTOMATION_HMAC_SECRET` / `APEX_AUTOMATION_TENANT_ID` | Automation endpoint | See [scripts/README.md](scripts/README.md). |
| `SENTRY_DSN` / `SENTRY_ENVIRONMENT` / `SENTRY_RELEASE` | Optional, Worker only | Server-side Sentry error reporting. `SENTRY_DSN` is a Worker secret; without it Sentry is disabled. `SENTRY_ENVIRONMENT` defaults to `unset`. |
| `APEX_REQUIRE_2FA_FOR_STAFF` | Optional | `on` refuses admin/manager sessions without a verified TOTP. Keep off until every staff member has enrolled under supervision. |
| `APEX_ALLOW_DEV_FIXTURES` | Seed only | Set on the seed command line only; never in a deployment. |
| `APEX_SKIP_DB_TESTS` | Tests only | `1` explicitly skips integration tests (see below). |
| `APEX_AUTH_RATE_LIMIT_RELAXED_FOR_TESTS` | Tests only | Refused unless `BETTER_AUTH_URL` is loopback. |

### Security behavior

- Better Auth rate limiting is stored in PostgreSQL: five sign-ins per minute per Cloudflare client address, and five attempts per minute per address for each second-factor endpoint. Sessions are database-backed with a 7-day sliding lifetime and no cookie cache. TOTP and backup codes are available at sign-in. Auth cookies are always Secure with the `__Secure-` prefix; only a plain-http loopback `BETTER_AUTH_URL` (local development and tests) turns that off, and any other non-https value is refused.
- Inquiry intake is limited per caller per hour, with a workspace-wide backstop and a hard ceiling.
- Inquiry and lead-activity evidence is append-only. The only permitted change is an operator-run personal-data redaction (see Operator scripts).
- API errors never expose internal error text: validation failures return 422 with a safe message, conflicts 409, and unexpected failures a generic 503.
- Server errors go to Sentry (`@sentry/cloudflare`, wrapped around the Worker in `apps/web/worker.ts`) only when the `SENTRY_DSN` secret is set, and only to the DSN's own host. An event carries the `route`, `status`, `code` and `causeName` tags, the exception type with a redacted summary (never the message), stack frame locations (file, function, line), environment and release, the runtime, OS and cloud-provider contexts, and the SDK name and version. The error message, URL, headers, body, cookies, user, breadcrumbs, local variables and source lines are never sent. Performance tracing, logs and metrics are disabled, and transactions are never sent.

## Testing and CI

`bash scripts/ci.sh` is the gate. GitHub Actions runs two owner-approved workflows only: `ci.yml` runs `scripts/ci.sh` with browsers on pull requests and on pushes to `main` (writing a `ci-receipt-<sha>` artifact), and `deploy-staging.yml` is the only workflow that deploys, and it deploys staging only after `ci.yml` passes on `main` (see below). CI itself never deploys. The scope guard blocks any other change under `.github/` without owner approval. Export a disposable local `DATABASE_URL` first. In order it:

1. Installs locked dependencies, runs ESLint and the Prettier check (changed files only), applies migrations, typechecks, runs Vitest, builds Next.js once and runs the documentation guard, the scope guard and their self-tests.
2. Runs the Playwright application and marketing suites and the local automation and release app smokes.
3. Builds the OpenNext Worker and runs the `wrangler dev --local` smoke and the proposal renderer Worker smoke.

Each browser and Worker stage uses its own freshly created, seeded `apex_ci_*` database (dropped afterwards). Ports 3100, 3102 and 3104 must be free. ci.sh generates disposable auth and share secrets when you have not exported them, and never writes, prints or passes them as arguments.

- A missing prerequisite fails the run with a specific remedy. For example, missing Playwright browsers: `corepack pnpm --filter @apex/web exec playwright install chromium firefox` (ci.sh never downloads them). Set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` to use a system Chromium.
- Local `.env*` files (other than `.env.example`) and `apps/web/.dev.vars*` make the preflight fail, because they would override what ci.sh passes.
- The only opt-outs are `APEX_CI_SKIP_E2E=1` (browser suites and app smokes) and `APEX_CI_SKIP_WORKER=1` (Worker build and smokes). A run with skips ends `CI PASSED WITH EXPLICIT SKIPS: ...`, never `CI PASSED (all stages ran)`. `APEX_CI_PREFLIGHT_ONLY=1` checks prerequisites only.
- The format check compares against `FORMAT_BASE_REF`, then `DOCS_BASE_REF`, then `origin/main`. `corepack pnpm run format:write` rewrites only those changed files.

**CI and deploy reporting to Sentry.** Every `ci.yml` run and every `deploy-staging.yml` run that proceeds to deploy or roll back (a run that stands down because `main` moved on reports nothing) is reported to the Sentry project `apex-ci` by `scripts/sentry-ci-report.mjs`. Check-ins (`in_progress`, then `ok` or `error` with the duration) go to the monitor `apex-ci` for pushes to `main` only, and to `apex-staging-deploy` for each deploy or rollback; pull request and manual CI runs send no check-ins. A cancelled run closes its check-in as `error`: these runs are never cancelled automatically, so a cancel means a person stopped it or it hit its timeout, and showing it as `ok` would hide a hung deploy. Each monitor expects a check-in about monthly (interval of 1 month, the 28-day maximum margin), opens an issue after one failure and resolves it after one success, and missed check-ins and timeouts also open issues. Sentry creates the monitors itself, and `monitor_config` is re-sent on every check-in, so edits made to a monitor in the Sentry UI are overwritten by the next run. When a run fails (including pull request and manual CI runs), or a push to `main` or a deploy is cancelled, one error event names the stage it was in (`cancelled` if no step failed) and links to the run; cancelled pull request and manual runs stay quiet because they are usually superseded; events are grouped by workflow, stage and environment (`main`, `pull-request`, `manual` or `staging`). To turn it on, copy the `apex-ci` project's DSN into the repository secret `SENTRY_CI_DSN` (Settings → Secrets and variables → Actions). Without the secret the steps print one line and skip (pull requests from forks never receive secrets and skip too). Reporting can never fail a run: any problem (bad DSN, network, non-2xx, 10-second timeout) prints a warning and exits 0. The DSN goes only to the reporting steps, never to `scripts/ci.sh`, and is never printed. What is sent: the commit SHA (as a tag), repository, branch (runs on `main` and deploys only), event name, pull request number, run URL and attempt, the failing stage and the run's pass or fail status. Not sent: commit messages, pull request titles, log contents, environment variables or any secret. `scripts/sentry-ci-report.test.mjs` runs inside `ci.sh`, and `--dry-run` prints an envelope without sending it.

Individual commands (from the repo root unless noted):

| Command | What it runs |
|---|---|
| `corepack pnpm -r test` | Vitest unit and integration tests. Vitest migrates a template database and clones one per worker (up to 4) on the DATABASE_URL server, so the role needs superuser or CREATEDB. **Fails** if integration files are collected without `DATABASE_URL`; `APEX_SKIP_DB_TESTS=1` runs unit tests only and prints that it is not a full pass. |
| `corepack pnpm --filter @apex/web test:e2e` | Playwright application suite at 375, 390, 768 and 1440 px (seed fixtures first). |
| `corepack pnpm --filter @apex/web test:marketing` | Public website suite on Chromium and Firefox (`PLAYWRIGHT_WEBKIT=1` adds WebKit). |
| `corepack pnpm --filter @apex/web test:proposals` | Proposal Studio browser suite. |
| `test:automation-smoke`, `test:release`, `test:worker`, `test:proposal-worker` (`@apex/web`) | The smokes ci.sh runs, for use on their own. |
| `corepack pnpm --filter @apex/web test:performance` | Manual Lighthouse audit against a production server on port 3100; writes `apps/web/tests/verification/lighthouse.json`. |
| `APEX_ALLOW_DEV_FIXTURES=1 corepack pnpm --filter @apex/web exec tsx tests/migrations.mts` | Fresh install, upgrade, rerun and schema parity for core migrations. |

Playwright web servers build the app first unless `APEX_E2E_PREBUILT=1` (ci.sh sets it after its single build). `PLAYWRIGHT_REUSE_SERVER=1` reuses a running server. See [tests/README.md](tests/README.md) for what the suites cover.

## Operator scripts

All scripts take the database from `DATABASE_URL` in a private environment and never print it. Run them from the repo root with `corepack pnpm --filter @apex/web <script>`.

| Script | Purpose |
|---|---|
| `db:migrate` | Applies the core and proposal migration ledgers. Additive and journaled. |
| `db:seed` | Local fixtures only (opt-in, loopback-only, non-production). |
| `db:backfill-artifacts` | Moves legacy proposal artifact bytes from PostgreSQL to R2. Dry run by default; `--apply` must run as a member of `apex_artifact_offloader`. |
| `db:purge-automation-receipts` | Deletes expired automation claim receipts. Dry run by default; `--apply` needs `apex_automation_receipt_purger`. No scheduler exists, so an operator must run it. |
| `db:redact-crm-personal-data` | Answers an erasure request: `--tenant <uuid> (--email <address> \| --lead <uuid>) --reference <ticket> [--apply]`. Replaces personal fields in inquiries (including the project address), the lead and its activity with a redaction marker, deletes the person's customer contacts, redacts the addresses of properties belonging to customers it redacts, and records a `lead.redacted` activity. It also replaces the whole working-estimate draft of each matching lead with an empty one (the application then refuses further saves on that lead, and a re-run blanks any estimate saved late). It lists customers with dependent records, and their properties, for manual review instead of changing them. `--apply` needs `apex_crm_redactor`, and the operator principal needs SELECT and UPDATE on `estimates`. |

Grant each operator role only to the principal that runs that script, never to the application or Hyperdrive role, and revoke it afterwards. PostgreSQL 16+ gives a role's creator an implicit non-inheriting membership, which deliberately does not count. Exact privileges and procedures are in [scripts/README.md](scripts/README.md). Workspace and account provisioning is a separate gated CLI documented in [packages/database/README.md](packages/database/README.md).

## Controlled staging deployment and rollback

No provider connection, customer messaging, publication or spend happens automatically. Staging (never production) is deployed only by the `deploy-staging.yml` workflow on GitHub-hosted runners, so no deployment depends on a workstation. **Automatic deploy (owner decision 2026-12-07):** after a merge to `main`, once `ci.yml` has passed for that push, the workflow deploys that exact commit to staging. Only a successful `ci.yml` push run on `main` from this repository starts it (never a pull request or fork), and the deploy job runs under the `staging` environment. Auto-deploy has no human approval; a required reviewer on that environment is optional (if set, every auto-deploy waits for it). **Newest only:** if `main` has moved past the commit by the time its CI finishes, that run stands down with a summary note and the newer commit deploys when its own CI passes. If that newer commit's CI fails, nothing deploys until a later commit passes; dispatch the earlier commit manually if it is needed. Manual dispatch (below) still deploys a chosen commit on `main` and is the only way to roll back. Migrations stay a manual step: apply any migration a commit adds before merging it. As a guard, an automatic run refuses to deploy when `packages/database/migrations` differs between the live commit (read from the live Worker version's message) and the commit being deployed, when that message cannot be read, or when the live commit is not in history; it fails with a summary telling you to apply the migrations and `apex_app` grants, then dispatch the deploy by hand (manual dispatch skips this guard). Runs share one `deploy-staging` queue and GitHub keeps only one pending run per group, so a manual dispatch waiting behind an auto-deploy can be replaced by a newer auto run; check that your run was not cancelled.

1. **Verify the release.** CI must have passed on `main` for the exact commit (`ci.yml` on push, which writes the `ci-receipt-<sha>` artifact). The deploy workflow refuses a commit without it, and its release receipt records the build's file hashes.
2. **Database.** Provision a dedicated staging PostgreSQL with TLS, backups and restricted runtime credentials. Take a verified snapshot, then run `db:migrate` as a migration role (with `CREATEROLE`, or with the three operator roles pre-created). Never seed fixtures into staging. Provision the tenant, account and membership with the CLI in `packages/database/README.md`. **Migrations are a manual operator step: the deploy workflow never runs them.** Apply any migration a commit adds, with the `apex_app` grants, to staging before merging it. Auto-deploy refuses a commit range that touches `packages/database/migrations`, so such a commit is deployed by manual dispatch afterwards.
3. **Hyperdrive.** From `apps/web`, in an authorized private terminal: `corepack pnpm exec wrangler hyperdrive create apex-3-0-staging-db --connection-string "$STAGING_DATABASE_URL" --caching-disabled --sslmode verify-full`. The credential is passed as a process argument, so prefer the Cloudflare dashboard if that is unacceptable. Keep SQL response caching disabled so authorization and workflow reads stay current, and verify certificate checking and least-privilege access.
4. **Worker config and secrets.** The workflow renders the untracked `apps/web/wrangler.staging.jsonc` at run time with `scripts/render-staging-config.mjs`, taking `main`, the compatibility settings and assets from the tracked `wrangler.jsonc`; nothing environment-specific is committed. The values come from the GitHub `staging` environment (Settings > Environments > staging). Variables: `CLOUDFLARE_ACCOUNT_ID`, `APEX_WORKER_NAME`, `APEX_HYPERDRIVE_ID`, `APEX_R2_BUCKET` (a private bucket), `APEX_BASE_URL` (exact HTTPS origin), `APEX_INQUIRY_TENANT_ID`, `APEX_TURNSTILE_SITE_KEY` (public, compiled into the build) and `APEX_SENTRY_ENVIRONMENT`. Secret: `CLOUDFLARE_API_TOKEN`, an account-scoped token with Workers Scripts Edit only. The environment's deployment branch policy stays limited to `main`; a required reviewer is optional because auto-deploy has no human approval. This token must never be able to reach production: auto-deploys run merged code with it and no human gate, so production must use a separate Cloudflare account, or a token that cannot reach the production Worker. The deploy job fails closed if any value is missing. Never set `DATABASE_URL` on the Worker. The Worker's own secrets (`BETTER_AUTH_SECRET`, `PROPOSAL_SHARE_SECRET`, `TURNSTILE_SECRET_KEY`, `SENTRY_DSN`) live on the Worker, persist across deploys, and are entered once with `corepack pnpm exec wrangler secret put <NAME> --config wrangler.staging.jsonc` from an authorized private terminal. Sentry stays disabled without `SENTRY_DSN`. Set `TURNSTILE_SECRET_KEY` to the secret of the same widget as the site key: a secret from another widget makes every inquiry fail with 503. Keep automation secrets unset until a dedicated staging automation principal is authorized. Never reuse development credentials.
5. **Deploy.** Runs automatically after CI passes on a merge to `main` (newest commit only). To deploy a specific commit by hand, dispatch from `main`: `gh workflow run deploy-staging.yml --ref main -f sha=<40-character-sha> -f operation=deploy`, then approve the `staging` environment if a reviewer is configured. The `plan` job checks the actor and ref, that the SHA is on `main` and that CI passed for it, before the `deploy` job (45 minute limit) checks out that exact SHA for the app and builds the Worker on Linux, while the release scripts always come from a second checkout of the dispatched `main` tip, records the live version (for an automatic run, then applying the migration guard above), deploys, verifies the live version, and smoke tests HTTPS (public routes 200, unknown route 404, unauthenticated API 401, no 5xx, and the new build's assets). If anything fails or the run is cancelled after the deploy it rolls back to the previous version automatically, confirms that version is live again, re-smokes and still fails the run. A `release-receipt-<sha>-<attempt>` artifact (90 days) and the run summary hold the SHA, actor, previous and new Worker version ids, build hashes, smoke results and outcome; they contain no secrets. Never build or deploy from native Windows: a Windows OpenNext build produces a Worker that answers every route with 500 (`Dynamic require of "/.next/server/middleware-manifest.json"`).
6. **Manual smoke test over HTTPS** after the automated one. The automated smoke does not exercise Hyperdrive or the database (the unauthenticated 401s fail before any database access), so this signed-in check is still required: manager login with a `Secure`+`HttpOnly` cookie; inquiry submission, retry and receipt; opportunity and Today persistence after refresh; member denial for CRM, marketing and design; cross-tenant read and write denial; proposal generate, review, share, revoke and re-share; marketing and design workflows. Confirm persistence goes through Hyperdrive, and that Worker logs hold no secrets or customer payloads. Do not submit real customer messages or publish content.

**Rollback.** Take the previous version id from the release receipt (`previousVersion`) or from `wrangler deployments list --config wrangler.staging.jsonc`, then dispatch `gh workflow run deploy-staging.yml --ref main -f sha=<commit being restored> -f operation=rollback -f rollback_version=<version-id>`. It needs only a commit on `main` and a Worker version that exists (CI evidence is not required, so versions that predate the workflow can be restored; the receipt records whether a CI receipt existed). It runs the release scripts from the dispatched `main` tip, runs `wrangler rollback`, smoke tests and writes a receipt; no build runs. A failed rollback is never undone automatically: the run fails and its summary says the operator must choose a version and dispatch another rollback. Never run destructive down-migrations: the schema is additive. If data recovery is needed, stop writes, preserve the failed database, restore the pre-migration snapshot into a separate database, point Hyperdrive at it, redeploy the matching application and rerun the tenant, session and persistence checks. Restore must be rehearsed by the database operator; no live recovery time has been established.

Media uploads and remote media delivery need a separate private `MEDIA` bucket with tenant-scoped keys, MIME/size limits, expiring authenticated delivery and consent checks. Those adapters are not built, so creating a bucket does not enable them. For n8n imports and the Meta publishing requirements, see [scripts/README.md](scripts/README.md).

## Builder handoff

[STATE.md](STATE.md) · [MISSION.md](MISSION.md) · [AGENTS.md](AGENTS.md) · [CLAUDE.md](CLAUDE.md) · [MEMORY.md](MEMORY.md)

[APEX-3.0-MASTER-BLUEPRINT.md](docs/product/APEX-3.0-MASTER-BLUEPRINT.md) · [APEX-DESIGN-STUDIO-MATERIAL-ATELIER-VISION.md](docs/product/APEX-DESIGN-STUDIO-MATERIAL-ATELIER-VISION.md) · [README.md](docs/architecture/README.md)
