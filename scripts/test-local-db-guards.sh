#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
for case_url in 'postgres://localhost/invalid?host=example.invalid' 'postgres://127.0.0.1/invalid?hostaddr=203.0.113.1' 'https://localhost/invalid'; do
  for task in 'tests/migrations.mts' '../../packages/database/seed.ts'; do
    if result=$(APEX_ALLOW_DEV_FIXTURES=1 DATABASE_URL="$case_url" corepack pnpm --filter @apex/web exec tsx "$task" 2>&1); then
      echo "FAIL: local database guard accepted an unsafe connection" >&2
      exit 1
    fi
    if [[ "$result" != *'PostgreSQL URL without driver query overrides'* ]]; then
      echo "FAIL: connection was not rejected by the local-only guard" >&2
      exit 1
    fi
  done
done
# scripts/ci.sh applies the same contract before it runs anything slow.
for case_url in 'postgres://localhost/invalid?host=example.invalid' 'postgres://127.0.0.1/invalid?hostaddr=203.0.113.1' 'https://localhost/invalid' 'postgres://db.example.invalid/invalid'; do
  if result=$(DATABASE_URL="$case_url" node scripts/ci-support.mjs check database 2>&1); then
    echo "FAIL: ci.sh preflight accepted an unsafe connection" >&2
    exit 1
  fi
  if [[ "$result" != *'PostgreSQL URL without driver query overrides'* && "$result" != *'is not a loopback host'* ]]; then
    echo "FAIL: ci.sh preflight did not reject the connection with a specific message" >&2
    exit 1
  fi
done
echo 'Local database URL override guards: PASS (6 rejection cases, 4 ci.sh preflight cases)'
