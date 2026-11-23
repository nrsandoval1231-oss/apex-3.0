# Validation Report

## Controlled staging build — 2026-11-11

This dated section supersedes the historical verification status below. No remote deployment, customer communication, social publication, advertising spend, or external provider connection was performed. GitHub Actions remains prohibited; validation uses local infrastructure.

The exact reviewed release SHA, final PR inventory, gate dispositions and package identity are recorded in the final handoff and external `release.json`. Use that SHA, not an unreviewed later branch tip. The staging operator procedure and rollback are in the root README under **Controlled staging deployment and rollback**.

### A. Implemented and verified locally

- Existing merged CRM: three-division website intake, canonical customer matching, consent/UTM evidence, duplicate prevention, idempotent receipts, ownership, qualification, follow-ups, consultations, stages and Today actions. No inquiry creates a construction Project.
- Marketing Studio: persistent campaigns and asset provenance metadata, draft/regeneration workflows, deterministic concept SVG/carousel rendering, reel storyboards, immutable artwork-bearing revisions, exact-revision approval, internal scheduling/cancellation, calendar lists and workflow reporting. Today surfaces review work and explicit feed failure. No status represents external publication.
- Source-backed design revision workflow attached to an opportunity, immutable history, unverified supplied measurements, tenant/actor references and optimistic concurrency. No engineering, pricing or acceptance decision is invented.
- Signed local automation jobs: tenant mapping, durable enqueue/claim/completion idempotency, concurrent expiring leases, exact receipts and append-only evidence. The local worker actually executes weekly/monthly planning, static/carousel generation and quality review. Unsupported provider work fails explicitly.
- Explicit operator account provisioning with Better Auth hashes, valid sign-in input limits, unverified email ownership, transaction/locking, safe retries and no implicit privilege/password changes.

### B. Awaiting external configuration or live verification

- Cloudflare staging identity, provisioned Hyperdrive origin/ID, HTTPS session cookies, upstream PostgreSQL TLS and controlled live persistence smoke. Local Wrangler proves local runtime behavior only.
- Official provider identities, permissions and protected tokens; external creative/media/Meta connectivity and recovery times have not been established. No mock test or local receipt proves an external connection.

### C. Incomplete

- Seven n8n exports are disabled, syntax-validated **unavailable contract templates**, not completed executing n8n workflows. The signed n8n client, external research/notification/publishing/performance adapters and runtime import/execution verification remain work.
- Private R2 upload/delivery, verification of actual media bytes/rights, photographic/video provider rendering, encoded reels, external publishing receipts and campaign performance ingestion.
- Property identity workflows, richer CRM-to-campaign joins and signed-contract revenue reporting; no monetary pipeline or gross profit is fabricated from lead stages.
- Estimating/quantities/pricing, issued proposals, contract acceptance and contracted Project/Job creation, procurement/vendors, change orders, billing authority, closeout and warranty. Existing project/task/milestone functionality is retained.
- Larger-scale pagination, fine-grained field authorization, account administration UI and live monitoring/Sentry are not certified for production.

### Engineering harness and independent review

Root coordinated worktrees, dependency order, central migrations, integration and release artifacts. Sol 6.1 independently implemented and executed integrated release smoke and navigation diagnosis. Luna 6 builders owned marketing persistence, studio UI/Today, creative rendering/rotation, automation contracts/local execution, design revisions and subsequent provisioning. Astra independently inspected architecture at Gate A and actual commits/evidence at security Gate B; final exact-commit Gate C and deployment/rollback Gate D are recorded in the handoff manifest. No token/cost telemetry was available.

Resolved review findings included tenant-scoped actor references, streamed request bounds, immutable UPDATE/DELETE/TRUNCATE protections, safe URL schemes, exact artwork approval evidence, preview validation without losing drafts, retry-safe client keys, failed-feed unknown states, expiring/replay-safe automation leases, n8n code syntax, readable design contrast, Better Auth password/email compatibility and truthful email verification state. No live publishing path was enabled.

### Verification evidence

- Final local CI: 96 tests (84 web, 12 domain), workspace typechecks, frozen dependencies, migrations, production Next build and documentation guard passed.
- Fresh installation, upgrade from merged CRM `5bb1998f758391716ad939917810eb643cbbbd38`, idempotent reruns and schema parity passed, comparing constraints, indexes, triggers and function bodies and attempting forbidden evidence mutation. Unchanged declarative schema generation reports no drift. Local database override guards passed six rejection cases; CI reference/documentation guard tests passed.
- OpenNext Worker build passed. Local Wrangler existing operations smoke passed with signed sessions, isolation, persisted project/task/milestone/activity behavior and responsive captures; new integrated Worker smoke passed marketing/design/approval/scheduling and signed job receipt workflows with no external browser requests or page errors.
- Actual local HTTP executor runs persisted weekly planning, carousel output and quality findings to PostgreSQL; an unavailable performance provider persisted a failed job instead of invented metrics. Seven n8n exports passed inactive/credential-free/JavaScript syntax validation.
- Initial existing browser baseline: 56/56 passed at 375/390/768/1440. The expanded 76-case run initially had 72 passes: three new-test caption selectors collided with earlier viewport fixtures and were scoped to the correct record; one intermittent first CRM navigation did not commit despite valid flight data. Clean diagnostic passed 20/20, but original-case repetition reproduced 1/5 failures; the scoped lead-link prefetch correction then passed 10/10 original-case repetitions. The four studio viewport cases passed after the selector correction; eight responsive navigation cases also passed. All original assertions, timeouts and production rate limits are preserved. Public website/axe accessibility/regression acceptance passed 50/50 across Chromium 375/390/768/1440 and Firefox desktop. Its initial attempt correctly hit the existing 30/hour fallback intake limit after the navigation stress test had consumed the same fixture budget; the suite was restarted against a fresh disposable database, with rate limits unchanged. Final results are recorded in the handoff.

Evidence logs and failed-run traces were retained outside source in `/workspace/apex-evidence`; final selected fictional screenshots were retained with the release tests at that time; since the repository-hygiene change they are no longer tracked, are regenerated locally by the browser suites into the git-ignored `apps/web/tests/screenshots/`, and the committed copies remain only in Git history before that change. Earlier failures are not reported as passes. The preserved before/after navigation evidence is part of the exact candidate review; no assertion, timeout or rate limit was relaxed.

### PR inventory at the integration checkpoint

| PR | State | Exact head | Merge commit |
|---|---|---|---|
| [#16](https://github.com/nrsandoval1231-oss/apex-3.0/pull/16) | MERGED | `569cef0aae53c4c789a65ecd6ac5ed1a8b8c3ad8` | `5bb1998f758391716ad939917810eb643cbbbd38` |
| [#17](https://github.com/nrsandoval1231-oss/apex-3.0/pull/17) | MERGED | `12fff8e1650bffa0a403ccbfab2a3963c73267df` | `843238be50e4847943634bcdb3a0ff3f86a5590d` |
| [#18](https://github.com/nrsandoval1231-oss/apex-3.0/pull/18) | MERGED | `7bbc7a792f3e3b383b486095eb04b2401425d464` | `2f5f2a4bc701c11a88f871f7c0561ee0dc933043` |
| [#19](https://github.com/nrsandoval1231-oss/apex-3.0/pull/19) | MERGED | `06ac0b6c575f0e8b278437242a0cea529c86b8b4` | `ff0600a46d43a27312600c4db798f0aca45f0244` |
| [#20](https://github.com/nrsandoval1231-oss/apex-3.0/pull/20) | MERGED | `7ce697d92b364791c7a7462edfc14d5871f3350f` | `4a564b9fdedd2a529bc19989c62e47f047ee5e6d` |
| [#21](https://github.com/nrsandoval1231-oss/apex-3.0/pull/21) | MERGED | `85bd25c26c080ddb16eab9c2908c67f020c04a37` | `82b7c3581bbaf9939d832d411afba911bbaf5574` |
| [#22](https://github.com/nrsandoval1231-oss/apex-3.0/pull/22) | MERGED | `5d45e699f581cd06648f57d5f41ada8b4ef18d30` | `8af81ae91c6ab6cf4182995f8b61e68c9256f763` |
| [#23](https://github.com/nrsandoval1231-oss/apex-3.0/pull/23) | MERGED | `26c81179cf05a2e9cc130e442f505d17772d1797` | `40efc6488b33031af091c8c2c163e4ebf36d9431` |
| [#24](https://github.com/nrsandoval1231-oss/apex-3.0/pull/24) | MERGED | `de786fff413009e866796c6d83da6cb1ee5906d7` | `55a87020450d764d69b3d8c5d308f5747d3ad72d` |
| [#25](https://github.com/nrsandoval1231-oss/apex-3.0/pull/25) | MERGED | `1797f932ddc149bb25f6370c521f801635703e13` | `392355f3fe1a70616d8d78c3326f517eefb25301` |
| [#26](https://github.com/nrsandoval1231-oss/apex-3.0/pull/26) | MERGED | `3e184501135127681a3cc7239067d24b5234e13c` | `af31f7793afd7f29964a6fcd59eb526a38e92b23` |

---

## Historical 2026-11-05 baseline

Date: 2026-11-05  
Branch: `audit/legacy-recovery-20261105`  
Base: `feat/foundation-scaffold` at `561efad104f9c29219c4dd0014ad48659768816f`

## APEX 3.0 verification

A clean workspace was used because the persistent audit mount does not support package-manager symlinks. This is an environment accommodation, not a skipped check.

| Check | Result |
|---|---|
| `bash scripts/ci.sh` | **PASS** — complete local CI gate on 2026-11-05; exit code 0 |
| Dependency install and lockfile generation | **PASS** — three workspace projects recognized; frozen `pnpm-lock.yaml` accepted |
| `pnpm typecheck` | **PASS** — `@apex/domain` and `@apex/web` |
| `pnpm test` | **PASS** — 3 test files, 12 tests |
| `pnpm build` | **PASS** — Next.js 15.5.29 production build; `/` and `/_not-found` statically generated |
| Secret/customer-artifact source review | **PASS** — no private keys, token patterns, customer evidence, private pricing, or real `.env` files added |
| Legacy repository mutation | **NONE** — legacy work was cloned/read only; no pushes, branch changes, issues, or PRs created there |
| Production/deployment/provider changes | **NONE** |

The test breakdown is six geometry, four commercial, and two lifecycle tests. Expected values were independently derived from arithmetic rather than copied as snapshots.

## Legacy verification attempts

Legacy dependencies installed successfully. Focused legacy test commands were attempted, but this sandbox's package/workspace resolution prevented Vitest from loading the legacy tests (one missing local Vitest resolution and one base-tsconfig resolution failure). No legacy assertion failure was observed, and these commands are **not reported as passes**. The legacy repository's own recorded test evidence remains historical evidence, not verification of this APEX 3.0 branch.

## Unverified / outstanding

- The owner clarified that local CI is the required gate for this phase. `scripts/ci.sh` is the repeatable gate and passed with exit code 0. GitHub Actions is prohibited for APEX 3.0 by owner decision; no remote CI result is claimed.
- No browser acceptance beyond the production build, database, authentication, deployment, external provider, recovery, or real customer workflow exists yet.
- Full legacy Designer/Proposal engines were not ported or certified. Only the small recovered primitives in `@apex/domain` are covered by the new tests.
- Second-job engineering/commercial calibration, active construction pilot, remaining brand asset approvals, and all provider/production gates remain open.
- Draft PR #1 was closed as superseded and unmerged. PR #2 includes the underlying scaffold and is the single review/merge candidate.
