# Architecture Decision 001: Modular Monolith

Status: Proposed

- `apps/web`: Next.js application, route handlers and server-side orchestration.
- `packages/domain`: framework-independent business rules.
- `packages/database`: PostgreSQL persistence, migrations and repositories.
- `packages/ui`: shared presentation primitives.
- `packages/integrations`: third-party provider adapters.
- `packages/config`: shared tooling when justified.

Start with one deployable web application. Do not add microservices, queues, agents or event buses until a demonstrated requirement warrants them.

## Security requirements
Server-side authorization for every mutation, tenant/customer isolation where applicable, secure secret management, audit trails for financial changes, and no credentials in source control.
