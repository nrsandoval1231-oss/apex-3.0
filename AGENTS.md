# APEX 3.0

When stuck, uncertain, or recovering from context loss, reread the canonical PRD (or the governing mission or specification if no PRD exists), confirm the intended outcome and acceptance criteria, then continue within the approved scope.

## What this is

APEX is the unified operating system for Apex Designer Pools. One Next.js modular monolith serves the public site and private staff workspace on Cloudflare Workers, backed by PostgreSQL.

## Read first

[Master blueprint](docs/product/APEX-3.0-MASTER-BLUEPRINT.md) and [architecture](docs/architecture/README.md).

## Product rules

- Preserve the core journey: public inquiry → lead/customer/property → opportunity → proposal → customer review.
- Enforce deny-by-default server-side authorization, financial integrity, provenance and immutable issued evidence. QuickBooks remains the external accounting authority.
- Keep default Wrangler bindings as placeholders and environment-specific bindings in their own untracked Wrangler configs.

## Verify

- Run locally with `pnpm dev`. Verify with `bash scripts/ci.sh`.
- CI runs the feature-freeze guard `scripts/check-scope.mjs`.

## Safety

- Production deploys need the owner's go-ahead.
- Tests never touch production or retained data.
- No secrets, credentials or customer data in Git or logs.
- Paid providers stay within their configured spend caps.
- No destructive data actions or history rewrites without the owner's go-ahead.
