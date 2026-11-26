# APEX 3.0 — Builder Rules

## Mission
Ship a working operating system for Apex Designer Pools. Working, tested product behavior takes priority over reports, scaffolding and speculative architecture.

## Canonical stack — owner locked 2026-11-05
- TypeScript strict; Next.js App Router and React; pnpm workspaces.
- Tailwind CSS v4; shadcn/ui with Radix primitives; Lucide icons.
- React Hook Form and Zod for complex forms; TanStack Table for advanced tables; FullCalendar only when scheduling UI needs it.
- PostgreSQL with Drizzle ORM/Drizzle Kit; Better Auth for authentication; deny-by-default server-side authorization.
- Cloudflare Workers hosting using the OpenNext Cloudflare adapter; Cloudflare Hyperdrive for PostgreSQL connectivity and R2 for object storage.
- Vitest for unit/integration tests; Playwright for browser acceptance; local CI via scripts/ci.sh. GitHub Actions is prohibited for APEX 3.0.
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

## Immediate priority
Complete the Designer Pools revenue lifecycle as connected, persistent workflows: Lead → Customer → Property → Design → Estimate → Proposal → Contract → Job → Construction → Billing → Closeout. The money path (Property → Estimate → Contract → Job → Billing) takes precedence over marketing automation, publishing, copilots, analytics, customer portals, other divisions' workflows and speculative Designer capabilities. Keep the current canonical blueprint as reference, not a new documentation task.
