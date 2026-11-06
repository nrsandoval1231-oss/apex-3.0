#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

CI_BIN_DIR="$(mktemp -d)"
trap 'rm -rf "$CI_BIN_DIR"' EXIT
corepack enable --install-directory "$CI_BIN_DIR"
export PATH="$CI_BIN_DIR:$PATH"

pnpm install --frozen-lockfile
pnpm run typecheck
pnpm run test
pnpm run build
bash scripts/check-docs.sh
