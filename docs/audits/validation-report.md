# Validation Report

Date: 2026-11-05  
Branch: `audit/legacy-recovery-20261105`  
Base: `feat/foundation-scaffold` at `561efad104f9c29219c4dd0014ad48659768816f`

## APEX 3.0 verification

A clean workspace was used because the persistent audit mount does not support package-manager symlinks. This is an environment accommodation, not a skipped check.

| Check | Result |
|---|---|
| Dependency install and lockfile generation | **PASS** — three workspace projects recognized; `pnpm-lock.yaml` generated |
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

- The GitHub Actions workflow could not be pushed because the authenticated connection lacks workflow-file write scope. No remote CI result exists or is claimed. Before merge, an authorized maintainer must install an equivalent frozen-lockfile install/typecheck/test/build workflow and confirm it passes on the PR head.
- No browser acceptance beyond the production build, database, authentication, deployment, external provider, recovery, or real customer workflow exists yet.
- Full legacy Designer/Proposal engines were not ported or certified. Only the small recovered primitives in `@apex/domain` are covered by the new tests.
- Second-job engineering/commercial calibration, active construction pilot, brand source approvals, and all provider/production gates remain open.
- Draft PR #1 already contains the underlying scaffold. This audit PR targets `main` from a branch based on that scaffold; review should reconcile the two PRs rather than merge both independently.
