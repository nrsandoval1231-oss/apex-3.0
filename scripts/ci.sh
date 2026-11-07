#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

# The documentation guard compares the PR branch with origin/main. Single-
# branch clones do not fetch that ref by default, so fetch the canonical base
# before running the slower checks. Never replace a missing custom base with a
# different ref; that could hide added documentation.
DOCS_BASE_REF="${DOCS_BASE_REF:-origin/main}"
if ! git rev-parse --verify "$DOCS_BASE_REF^{commit}" >/dev/null 2>&1; then
  if [[ "$DOCS_BASE_REF" != "origin/main" ]]; then
    echo "CI: configured documentation base ref '$DOCS_BASE_REF' is missing" >&2
    exit 1
  fi
  if ! git remote get-url origin >/dev/null 2>&1; then
    echo "CI: documentation base origin/main is missing and no origin remote is configured" >&2
    exit 1
  fi
  if ! git fetch --no-tags origin main:refs/remotes/origin/main; then
    echo "CI: could not fetch documentation base origin/main" >&2
    exit 1
  fi
  if ! git rev-parse --verify 'origin/main^{commit}' >/dev/null 2>&1; then
    echo "CI: fetched documentation base origin/main is not a commit" >&2
    exit 1
  fi
fi
export DOCS_BASE_REF

DOCS_COMPARE_MODE="${DOCS_COMPARE_MODE:-pr}"
DOCS_HEAD_REF="${DOCS_HEAD_REF:-HEAD}"
if [[ "$DOCS_COMPARE_MODE" == "pr" ]] && ! git merge-base "$DOCS_BASE_REF" "$DOCS_HEAD_REF" >/dev/null 2>&1; then
  echo "CI: documentation base '$DOCS_BASE_REF' and head '$DOCS_HEAD_REF' have no merge base; fetch complete history or deepen this shallow clone" >&2
  exit 1
fi

CI_BIN_DIR="$(mktemp -d)"
trap 'rm -rf "$CI_BIN_DIR"' EXIT
corepack enable --install-directory "$CI_BIN_DIR"
export PATH="$CI_BIN_DIR:$PATH"

pnpm install --frozen-lockfile
if [[ -z "${DATABASE_URL:-}" ]]; then
  echo "CI: DATABASE_URL must point to a disposable local PostgreSQL database for integration checks" >&2
  exit 1
fi
pnpm --filter @apex/web db:migrate
pnpm run typecheck
pnpm run test
pnpm run build
bash scripts/check-docs.sh
