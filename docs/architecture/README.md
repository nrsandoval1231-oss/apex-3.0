# Architecture Decision 001: Modular Monolith

Status: Accepted for the foundation; implementation boundaries remain unproven until the first vertical slice.

- `apps/web`: Next.js application, route handlers and server-side orchestration.
- `packages/domain`: framework-independent business rules; executable package added by the legacy recovery audit.
- `packages/database`: PostgreSQL persistence, migrations and repositories; no ORM selected yet.
- `packages/ui`: shared presentation primitives and recovered tokens.
- `packages/integrations`: third-party provider adapters, never hidden system authorities.
- `packages/config`: shared tooling when justified.

Start with one deployable web application. Do not add microservices, queues, agents or event buses until a demonstrated requirement warrants them. PostgreSQL owns operational workflow state; the design engine owns measured quantities; the estimating domain owns prices; QuickBooks remains the proposed accounting authority until an owner changes that decision.

## Security requirements
Server-side authorization for every mutation, tenant/customer isolation where applicable, secure secret management, audit trails for financial changes, and no credentials in source control. Do not copy the legacy disabled-RLS posture without an explicit threat-model decision.
