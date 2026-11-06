# Database

PostgreSQL access, Drizzle schema and versioned migrations for the saved staff workspace live here. The schema is independent of the legacy application.

Run `pnpm --filter @apex/database migrate` with `DATABASE_URL` in the environment against a fresh local database. Generated schema changes use `pnpm --filter @apex/database generate`; custom SQL migration 0001 protects issued proposal versions, project acceptance evidence and audit history against UPDATE, DELETE and TRUNCATE. Future project-state editing needs a migration that protects acceptance columns while permitting authorized status changes; do not disable these triggers ad hoc.

The application connection does not auto-migrate or seed. Provision staff through the operator command described in the root README. Use separate least-privilege runtime and migration credentials before production. Current tests verify server authorization and evidence triggers; they do not establish RLS enforcement, disaster recovery or Cloudflare/Hyperdrive compatibility.

