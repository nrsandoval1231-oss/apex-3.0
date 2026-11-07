# Database

PostgreSQL is the operational system of record. Drizzle schema lives in `src/schema.ts`; generated, reviewed SQL and Drizzle journal/snapshots live in `migrations/`. API routes authenticate Better Auth sessions and derive the tenant from the signed-in user's membership. One membership per user is supported in this slice. All members can read workspace operations and manage tasks; managers and admins can also manage projects, milestones, and customer identity. Database composite foreign keys prevent cross-tenant project, owner, customer, and milestone relationships. Direct database access is privileged; this slice uses API authorization rather than PostgreSQL row-level security.

From the repository root, with PostgreSQL running locally:

```sh
corepack pnpm install --frozen-lockfile
export DATABASE_URL='postgres://apex:apex_local_only@127.0.0.1:5432/apex_dev'
corepack pnpm --filter @apex/web exec tsx ../../packages/database/migrate.ts
APEX_ALLOW_DEV_FIXTURES=1 corepack pnpm --filter @apex/web exec tsx ../../packages/database/seed.ts
```

The opt-in seed accepts loopback databases only and refuses `NODE_ENV=production`. It creates four clearly named fictional development users and two isolated workspaces, plus a customer in each workspace. Sign in as `manager@apex.local` with password `Apex-local-2026!`; admin, member, and outsider accounts use the same local-only password. Re-running the fixture resets those fixture passwords. No fixture is loaded by application runtime or migrations.

Configure `BETTER_AUTH_URL` to the exact local application origin and `BETTER_AUTH_SECRET` to a locally generated random value of at least 32 characters. Public sign-up is disabled. Pilot/production user and workspace provisioning remains an administrator operation; do not run development fixtures against customer databases.

Generate a migration after changing the schema:

```sh
corepack pnpm --filter @apex/web exec drizzle-kit generate --name descriptive-change
```

Apply migrations explicitly before starting a new version. The migrator uses Drizzle's migration journal and is safe to re-run. Tests exercise a real database when `DATABASE_URL` is set; without it the integration suites explicitly skip and do not prove persistence. They create and clean their own random workspace records, leaving local fixtures intact.

Cloudflare requests resolve the `HYPERDRIVE` binding when `DATABASE_URL` is absent. Hyperdrive pools use native `nodejs_compat` sockets to avoid a verified `pg-cloudflare` teardown error; direct local PostgreSQL keeps the default driver and TLS configuration. Each API request owns and closes its PostgreSQL pool; authentication and operations share that request's database through AsyncLocalStorage. `DATABASE_URL` is for explicit local development and migration execution. Live Cloudflare/Hyperdrive compatibility and production sessions still require a controlled deployed smoke test before production readiness can be claimed.
