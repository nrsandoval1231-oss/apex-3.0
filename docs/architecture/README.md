# APEX 3.0 Architecture — Modular Monolith

Status: Accepted foundation; canonical stack owner-locked 2026-11-05. Production runtime integration remains unverified.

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
- Local CI via scripts/ci.sh; Vitest and Playwright; manual/controlled Cloudflare Wrangler deployment after passing validation; Sentry before production. Do not use GitHub Actions.
- QuickBooks remains accounting authority; operational PostgreSQL owns workflow state.
- React Hook Form + Zod for complex forms; TanStack Table for advanced tables; FullCalendar only when justified by the calendar implementation.

## Guardrails
One deployable application. No separate API service, microservices, Redis, queues, event bus or autonomous agent framework without demonstrated requirements and owner approval. Install dependencies when needed, not all at once. Do not change locked stack choices without owner approval.

## Security and readiness
Authorize every object/action server-side; use least-privilege provider credentials and secure secret management. Financial transitions require auditability and idempotency. Do not copy legacy disabled-RLS assumptions. Do not claim Cloudflare, Hyperdrive, R2, Drizzle or Better Auth production readiness without an actual deployed integration smoke test.
