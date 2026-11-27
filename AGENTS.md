# APEX 3.0 — Builder Rules

## Mission
Ship a working operating system for Apex Designer Pools. Working, tested product behavior takes priority over reports, scaffolding and speculative architecture.

## Canonical stack — owner locked 2026-11-05
- TypeScript strict; Next.js App Router and React; pnpm workspaces.
- Tailwind CSS v4; shadcn/ui with Radix primitives; Lucide icons.
- React Hook Form and Zod for complex forms; TanStack Table for advanced tables; FullCalendar only when scheduling UI needs it.
- PostgreSQL with Drizzle ORM/Drizzle Kit; Better Auth for authentication; deny-by-default server-side authorization.
- Cloudflare Workers hosting using the OpenNext Cloudflare adapter; Cloudflare Hyperdrive for PostgreSQL connectivity and R2 for object storage.
- Vitest for unit/integration tests; Playwright for browser acceptance; local CI via scripts/ci.sh. GitHub Actions is limited to the two owner-approved workflows (2026-11-26): `.github/workflows/ci.yml` (runs scripts/ci.sh) and `.github/workflows/prepare-staging.yml` (builds the release manifest). No workflow may deploy or hold deployment credentials, and none may be added or changed without explicit owner approval; the scope guard enforces this.
- Sentry before production; QuickBooks remains external accounting authority through a bounded adapter.
- Do not replace any locked technology without explicit owner approval. Do not install future-stage dependencies prematurely.
- Cloudflare runtime compatibility, database driver/transactions, Better Auth sessions and OpenNext preview/deploy must be proven before production.
- Secrets and customer data never belong in Git.

## Documentation control
- Do not create new Markdown documents unless the owner explicitly requests one.
- Update an existing canonical document only when its content materially changes.
- The existing audit and blueprint documents are historical baseline, not invitations to expand.
- Do not generate per-task summaries, progress logs, handoff documents, planning directories, agent notes, or duplicate specifications.
- Keep explanations in the PR description, not new repository files.
- Do not bypass or weaken the documentation guard without explicit owner approval.

## Engineering
- Build one end-to-end working slice at a time.
- One deployable modular monolith; no separate API server, microservices, agent harness, event bus, or Redis without demonstrated need and owner approval.
- Reuse pure validated domain logic. Do not copy legacy applications wholesale.
- Preserve financial integrity, authorization, provenance and immutable issued evidence.
- Every PR must state shipped behavior, tests, risks and remaining blockers.
- Never claim a test, deployment or integration passed unless verified.
- Never commit secrets, production customer records or private rate cards.

## Environment configuration
- `apps/web/wrangler.jsonc` keeps placeholder Hyperdrive and R2 values. Staging and production bindings live only in their own untracked Wrangler configs (`wrangler.staging.jsonc`, later `wrangler.production.jsonc`), never in the checked-in default.

## Immediate priority — feature freeze, owner set 2026-11-26
Feature scope is frozen until the core path runs on Cloudflare staging and has been used by one real Apex customer.
- Core path: public inquiry → lead/customer/property → opportunity → proposal → customer review.
- Allowed work: bugs, security and financial-integrity fixes on the core path, and staging-readiness (live Hyperdrive and R2 bindings, secure production cookies, Sentry, OpenNext deploy and rollback).
- Not allowed without explicit owner approval: new features, screens, studios, integrations or automation, and expansion of Marketing Studio, Design Studio, calendar, tasks, projects or n8n automation.
- Hardening outside the core path waits unless it fixes a security or data-integrity defect.
- `scripts/check-scope.mjs` enforces this in CI. Never set `APEX_SCOPE_APPROVED` and never weaken the scope guard without the owner's explicit approval in the conversation; quote that approval in the PR.
- Every PR description states which core-path step it advances.
Keep the current canonical blueprint as reference, not a new documentation task.
