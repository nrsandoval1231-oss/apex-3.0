# Database

PostgreSQL is the operational system of record. The schema barrel is `src/index.ts`; base identity/operations live in `src/schema.ts`, with dedicated marketing/design/automation schema modules; generated, reviewed SQL and Drizzle journal/snapshots live in `migrations/`. API routes authenticate Better Auth sessions and derive the tenant from the signed-in user's membership. One membership per user is supported in this slice. All members can read workspace operations and manage tasks; managers and admins can also manage projects, milestones, and customer identity. Database composite foreign keys prevent cross-tenant project, owner, customer, and milestone relationships. Direct database access is privileged; this slice uses API authorization rather than PostgreSQL row-level security.

Managers/admins additionally read and manage Leads through Opportunities; members receive no CRM data and cannot be assigned as lead owners. Leads reference the same `customers` table as projects. Public inquiry routing uses the server-only `APEX_INQUIRY_TENANT_ID`, never a caller-provided tenant. No inquiry creates a Project. Customer contact reuse requires matching normalized email and name; conflicting names remain unlinked for staff review. Exact matching contact, division, service, and inquiry details reuse an open Lead while retaining each distinct submission's attribution. A later submission after won/lost creates fresh demand.

Intake receipts are immutable and keyed by submission UUID: an identical retry succeeds, changed-payload reuse conflicts. Lead edits require the current version. Inquiry evidence and lead activity reject SQL UPDATE/DELETE/TRUNCATE; only privileged database administration can bypass those protections. Public intake bounds streamed JSON to 16 KiB and transactionally limits new submissions to 10/hour per hashed Cloudflare client address (30/hour shared fallback without the trusted header), plus 120/hour per workspace. Retries do not consume the limit. These limits require no external service; production anti-abuse configuration remains an operational decision. The initial workspace snapshot loads its CRM history in full; pagination is a later scaling step.

From the repository root, with PostgreSQL running locally:

```sh
corepack pnpm install --frozen-lockfile
export DATABASE_URL='postgres://apex:apex_local_only@127.0.0.1:5432/apex_dev'
corepack pnpm --filter @apex/web exec tsx ../../packages/database/migrate.ts
APEX_ALLOW_DEV_FIXTURES=1 corepack pnpm --filter @apex/web exec tsx ../../packages/database/seed.ts
```

The opt-in seed accepts loopback databases only and refuses `NODE_ENV=production`. It creates four clearly named fictional development users and two isolated workspaces, plus a customer in each workspace. Sign in as `manager@apex.local` with password `Apex-local-2026!`; admin, member, and outsider accounts use the same local-only password. Re-running the fixture resets those fixture passwords. No fixture is loaded by application runtime or migrations.

Configure `BETTER_AUTH_URL` to the exact local application origin and `BETTER_AUTH_SECRET` to a locally generated random value of at least 32 characters. Public sign-up is disabled. Pilot/production user and workspace provisioning remains an administrator operation; do not run development fixtures against customer databases.

For an explicitly approved staging workspace bootstrap, use the separate provisioning CLI with a controlled database URL and secret manager or protected shell environment. It requires `APEX_ALLOW_WORKSPACE_PROVISIONING=1`, `DATABASE_URL`, `APEX_PROVISION_TENANT_ID` (UUID), `APEX_PROVISION_TENANT_NAME`, `APEX_PROVISION_EMAIL`, `APEX_PROVISION_PERSON_NAME`, `APEX_PROVISION_ROLE` (`admin` or `manager`), and `APEX_PROVISION_PASSWORD` (12–128 characters, matching Better Auth's login limit). The command leaves email verification false because an operator entering an address does not verify ownership, prints only the tenant/user IDs and whether it created records, and never logs supplied values. Supply the password without putting it in shell history or command arguments, for example with silent `read -r -s` from a protected terminal or an environment injection from your approved secret manager. Then run:

```sh
corepack pnpm --filter @apex/web exec tsx ../../packages/database/provision.ts
```

An exact retry for an existing email/workspace/role/name returns `created: false` and never resets its password. A different membership, role, or name fails without changes. Review the selected `DATABASE_URL` and inputs before setting the explicit gate; this command does not load development fixtures.

Generate a migration after changing the schema:

```sh
corepack pnpm --filter @apex/web exec drizzle-kit generate --name descriptive-change
```

Apply migrations explicitly before starting a new version. The migrator uses Drizzle's migration journal and is safe to re-run. Tests exercise a real database when `DATABASE_URL` is set; without it the integration suites explicitly skip and do not prove persistence. They create and clean their own random workspace records, leaving local fixtures intact.

Cloudflare requests resolve the `HYPERDRIVE` binding when `DATABASE_URL` is absent. Hyperdrive pools use native `nodejs_compat` sockets to avoid a verified `pg-cloudflare` teardown error; direct local PostgreSQL keeps the default driver and TLS configuration. Each API request owns and closes its PostgreSQL pool; authentication and operations share that request's database through AsyncLocalStorage. `DATABASE_URL` is for explicit local development and migration execution. Live Cloudflare/Hyperdrive compatibility and production sessions still require a controlled deployed smoke test before production readiness can be claimed.


Generated migrations 0005–0007 include matching Drizzle snapshots. The deferred marketing current-revision foreign key, immutable evidence triggers and guarded design identity updates are intentionally SQL-owned invariants; preserve them when changing declarative tables. `apps/web/tests/migrations.mts` verifies fresh/upgrade/rerun parity including constraints, indexes, triggers, function bodies and attempted evidence mutation. `drizzle-kit generate` must report no declarative changes on an unchanged checkout.

Proposal evidence tables (versions, artifacts, generation receipts, events) reject SQL UPDATE/DELETE/TRUNCATE. The single exception is `proposal_artifacts`: migration 0001 moved artifact bytes to object storage (`storage_key`, `byte_size`; `content_base64` is retained only for legacy rows), and a legacy row may be updated exactly once to that form ("offload") when the guard trigger proves its bytes hash to the immutable `content_hash`, the new key/size are derived from it and nothing else changes. That update is also restricted to members of the `apex_artifact_offloader` role, which must be granted only to the principal that runs `db:backfill-artifacts` and never to the application/Hyperdrive role. Other roles, including a runtime role, are refused.

Migration 0008 adds Better Auth's `two_factor` table, `user.two_factor_enabled` and the global `rate_limit` table (not tenant data); the existing `membership_role` CHECK from migration 0000 limits `memberships.role` to admin, manager or member and is covered by a test. Migration 0009 replaces the blanket DELETE block on `automation_claim_receipts` with a gated retention purge: DELETE is refused unless the principal holds the `apex_automation_receipt_purger` role with inherited privileges (`pg_has_role(..., 'USAGE')`; created by the migration; grant it only to the operator principal that runs `db:purge-automation-receipts`, never to the application/Hyperdrive role), the receipt is at least one day old and its job lease is not current. The proposal `apex_artifact_offloader` gate uses the same predicate. Both roles are cluster-wide: databases sharing a PostgreSQL cluster (for example staging and production) share the roles and their grants. On PostgreSQL 16+ the principal that creates a role is automatically a non-inheriting member with ADMIN OPTION, which the gate deliberately does not accept; if the migrating principal is also the application/runtime role, run `REVOKE <role> FROM <migrator>` after migrating (and do not give the runtime role a normal grant). UPDATE and TRUNCATE remain rejected. `automation_job_events` stay fully immutable.

Marketing and Design Studio reads/writes are manager/admin-only and derive tenant identity from the signed session. Asset URLs, checksum, consent and rights are recorded staff assertions; no bytes are fetched or verified, and no R2 upload/delivery adapter is shipped. Content revisions retain the exact generated SVG/storyboard before hashing; approvals and internal schedules bind that evidence. An invalid/missing artifact cannot be approved or scheduled. Automation uses a separately configured server-owned tenant and HMAC principal; claims, enqueue and completion retries preserve durable receipts. The Meta publishing kind is disabled in the contract and excluded from claims.
