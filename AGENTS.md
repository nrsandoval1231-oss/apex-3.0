# APEX 3.0 — Builder Rules

## Mission
Ship a working operating system for Apex Designer Pools. Working, tested product behavior takes priority over reports, scaffolding and speculative architecture.

## Documentation control
- Do not create new Markdown documents unless the owner explicitly requests one.
- Update an existing canonical document only when its content materially changes.
- The existing audit and blueprint documents are historical baseline, not invitations to expand.
- Do not generate per-task summaries, progress logs, handoff documents, planning directories, agent notes, or duplicate specifications.
- Keep explanations in the PR description, not new repository files.
- Before creating any documentation, justify why code, tests, an existing document, or a PR description is insufficient.
- Do not bypass or weaken the documentation guard without explicit owner approval.

## Engineering
- Build one end-to-end working slice at a time.
- Prefer a modular monolith; no microservices, agent harness, event bus, or new service without demonstrated need.
- Reuse pure validated domain logic. Do not copy legacy applications wholesale.
- Preserve financial integrity, authorization, provenance and immutable issued evidence.
- Every PR must state shipped behavior, tests, risks and remaining blockers.
- Never claim a test, deployment or integration passed unless verified.
- Never commit secrets, production customer records or private rate cards.

## Immediate priority
Build the responsive branded application shell, then authentication, customer/property identity and lead intake. Keep the current canonical blueprint as reference, not a new documentation task.
