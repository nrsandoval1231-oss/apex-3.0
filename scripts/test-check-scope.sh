#!/usr/bin/env bash
# Exercises scripts/check-scope.mjs against throwaway repositories: which
# changes the scope guard blocks and which it allows.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
GUARD="$REPO_ROOT/scripts/check-scope.mjs"
TEMP_ROOT="$(mktemp -d)"
trap 'rm -rf "$TEMP_ROOT"' EXIT

n=0
new_repo() {
  n=$((n + 1))
  REPO="$TEMP_ROOT/repo-$n"
  git init -q -b main "$REPO"
  git -C "$REPO" config user.name "Scope Guard Test"
  git -C "$REPO" config user.email "scope-guard-test@example.invalid"
  mkdir -p "$REPO/apps/web/app/today" "$REPO/apps/web/lib"
  printf '{"dependencies":{"next":"15"}}\n' >"$REPO/apps/web/package.json"
  printf 'export default function P() { return null; }\n' >"$REPO/apps/web/app/today/page.tsx"
  printf 'export const v = 1;\n' >"$REPO/apps/web/lib/code.ts"
  git -C "$REPO" add -A && git -C "$REPO" commit -q -m base
  git -C "$REPO" switch -q -c feature
}
commit_all() { git -C "$REPO" add -A && git -C "$REPO" commit -q -m change; }
run_guard() { (cd "$REPO" && SCOPE_BASE_REF=main node "$GUARD" 2>&1); }
expect_blocked() {
  local what="$1" output
  if output="$(run_guard)"; then echo "FAIL: the guard allowed $what" >&2; exit 1; fi
  grep -Fq "$2" <<<"$output" || { echo "FAIL: $what not named:" >&2; echo "$output" >&2; exit 1; }
}
expect_allowed() {
  local output
  output="$(run_guard)" || { echo "FAIL: the guard blocked $1:" >&2; echo "$output" >&2; exit 1; }
}

new_repo; mkdir -p "$REPO/apps/web/app/widgets"; cp "$REPO/apps/web/app/today/page.tsx" "$REPO/apps/web/app/widgets/page.tsx"; commit_all
expect_blocked "a new page" "apps/web/app/widgets/page.tsx"

new_repo; mkdir -p "$REPO/apps/web/app/api/widgets"; printf 'export const GET = 1;\n' >"$REPO/apps/web/app/api/widgets/route.ts"; commit_all
expect_blocked "a new API route" "apps/web/app/api/widgets/route.ts"

new_repo; printf '{"dependencies":{"next":"15","left-pad":"1"}}\n' >"$REPO/apps/web/package.json"; commit_all
expect_blocked "a new dependency" "left-pad"

new_repo; mkdir -p "$REPO/packages/extra"; printf '{}\n' >"$REPO/packages/extra/package.json"; commit_all
expect_blocked "a new workspace package" "packages/extra/package.json"

new_repo; mkdir -p "$REPO/automation"; printf '{}\n' >"$REPO/automation/flow.json"; commit_all
expect_blocked "new automation" "automation/flow.json"

new_repo; mkdir -p "$REPO/.github/workflows"; printf 'on: push\n' >"$REPO/.github/workflows/deploy.yml"; commit_all
expect_blocked "a new workflow" ".github/workflows/deploy.yml"

new_repo; mkdir -p "$REPO/.github/workflows"; printf 'on: pull_request\n' >"$REPO/.github/workflows/ci.yml"; commit_all
git -C "$REPO" switch -q main; git -C "$REPO" merge -q --ff-only feature; git -C "$REPO" switch -q -c feature2
printf 'on: push\n' >"$REPO/.github/workflows/ci.yml"; commit_all
expect_blocked "a changed workflow" ".github/workflows/ci.yml"

new_repo; printf 'export const v = 2;\n' >"$REPO/apps/web/lib/code.ts"; printf 'x\n' >"$REPO/apps/web/lib/code.test.ts"
printf '{"dependencies":{"next":"16"}}\n' >"$REPO/apps/web/package.json"; commit_all
expect_allowed "a fix, a test and a version bump"

new_repo; git -C "$REPO" rm -q apps/web/app/today/page.tsx; commit_all
expect_allowed "removing a page"

new_repo; mkdir -p "$REPO/apps/web/app/widgets"; cp "$REPO/apps/web/app/today/page.tsx" "$REPO/apps/web/app/widgets/page.tsx"; commit_all
output="$(cd "$REPO" && SCOPE_BASE_REF=main APEX_SCOPE_APPROVED="owner ok" node "$GUARD" 2>&1)" || { echo "FAIL: approval ignored" >&2; exit 1; }
grep -Fq "OWNER-APPROVED EXCEPTION (owner ok)" <<<"$output" || { echo "FAIL: approval not reported" >&2; exit 1; }

echo "Scope guard tests: PASS ($n cases)"
