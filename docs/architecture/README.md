# APEX 3.0 Architecture — Modular Monolith

Status: Accepted foundation; canonical stack owner-locked 2026-11-05. Local PostgreSQL operations, Better Auth sessions, and OpenNext Worker packaging are implemented; live production runtime integration remains unverified.

- `apps/web`: Next.js App Router / React, server actions and route handlers.
- `packages/domain`: framework-independent TypeScript business rules.
- `packages/database`: PostgreSQL, Drizzle ORM and Drizzle Kit, migrations and repositories.
- `packages/ui`: Tailwind CSS v4, shadcn/ui / Radix primitives, Lucide icons, brand tokens.
- `packages/integrations`: bounded third-party provider adapters.
- `packages/config`: shared tooling only when justified.

## Canonical infrastructure
- Cloudflare Workers via OpenNext Cloudflare adapter; verify compatibility with deployed runtime before production.
- Cloudflare Hyperdrive for PostgreSQL connectivity; validate chosen driver, connection pooling and transactions in Workers.
- Cloudflare R2 for object storage, private by default.
- Better Auth for authentication; deny-by-default server-side role/object authorization.
- Local CI via scripts/ci.sh; Vitest and Playwright; manual/controlled Cloudflare Wrangler deployment after passing validation; Sentry before production. GitHub Actions only for the two owner-approved, non-deploying workflows named in AGENTS.md.
- QuickBooks remains accounting authority; operational PostgreSQL owns workflow state.
- React Hook Form + Zod for complex forms; TanStack Table for advanced tables; FullCalendar only when justified by the calendar implementation.

## Guardrails
One deployable application. No separate API service, microservices, Redis, queues, event bus or autonomous agent framework without demonstrated requirements and owner approval. Install dependencies when needed, not all at once. Do not change locked stack choices without owner approval.

## Security and readiness
Authorize every object/action server-side; use least-privilege provider credentials and secure secret management. Financial transitions require auditability and idempotency. Do not copy legacy disabled-RLS assumptions. Do not claim Cloudflare, Hyperdrive, R2, Drizzle or Better Auth production readiness without an actual deployed integration smoke test.


## Project operations foundation

The first persisted slice uses tenant memberships, customer identities, projects, tasks, milestones, and transactional activity in PostgreSQL. Route handlers derive tenant context from Better Auth sessions; all members read/manage tasks, while managers/admins manage projects, milestones, and customers. Composite foreign keys enforce same-tenant references. Privileged database access remains outside API authorization; RLS is not enabled in this slice. One membership per user is currently enforced.

A shared workspace snapshot connects Projects, Tasks, Calendar and Today. Mutations refresh shared client state and invalidate other local browser tabs; refocus loads changes from other users. Deterministic seven-day deadline/assignment/completeness rules run on those persisted records. No production route imports fictional data. Request-scoped PostgreSQL pools and Better Auth instances avoid sharing Worker I/O across requests. Deployment requires a real Hyperdrive binding, managed secrets, migrations, account provisioning and a controlled runtime smoke test; the checked-in Hyperdrive ID is explicitly a placeholder.
