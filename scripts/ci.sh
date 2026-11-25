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

# ---------------------------------------------------------------------------
# Stages and explicit skips
#
# Everything below runs by default: lint, formatting, migrations, typecheck,
# unit/integration tests, build, the documentation guard, the Playwright
# acceptance suites and the Worker smoke. A missing prerequisite FAILS the run
# with a specific message; nothing is skipped silently. The only opt-outs are
# the named variables below. A skipped run prints a banner first and exits 0
# with a closing line that says it was not a full pass.
#   APEX_CI_SKIP_E2E=1        skip the Playwright application and marketing suites
#   APEX_CI_SKIP_WORKER=1     skip the OpenNext build and the local Worker smoke
#   APEX_CI_PREFLIGHT_ONLY=1  run only the prerequisite checks (dependencies
#                             must already be installed) and stop
# ---------------------------------------------------------------------------
CI_STAGE="startup"
CI_SCRATCH_NAMES=()
CI_SCRATCH_URL=""
CI_WORKER_PID=""
CI_WORKER_GROUP=0
CI_WORKER_LOG=""

ci_flag() {
  case "${!1:-}" in
    "") return 1 ;;
    1) return 0 ;;
    *)
      echo "CI: $1 must be unset or exactly 1 (it is '${!1}')" >&2
      exit 1
      ;;
  esac
}

SKIP_E2E=0
SKIP_WORKER=0
PREFLIGHT_ONLY=0
if ci_flag APEX_CI_SKIP_E2E; then SKIP_E2E=1; fi
if ci_flag APEX_CI_SKIP_WORKER; then SKIP_WORKER=1; fi
if ci_flag APEX_CI_PREFLIGHT_ONLY; then PREFLIGHT_ONLY=1; fi

CI_SKIPPED=()
if ((SKIP_E2E)); then CI_SKIPPED+=("Playwright application and marketing suites (APEX_CI_SKIP_E2E=1)"); fi
if ((SKIP_WORKER)); then CI_SKIPPED+=("Worker build and smoke (APEX_CI_SKIP_WORKER=1)"); fi

ci_stage() {
  CI_STAGE="$1"
  echo
  echo "==> CI stage: $1"
}

ci_skipped_names() {
  local joined=""
  if ((SKIP_E2E)); then joined="e2e, marketing"; fi
  if ((SKIP_WORKER)); then joined="${joined:+$joined, }worker"; fi
  printf '%s' "$joined"
}

if ((${#CI_SKIPPED[@]} > 0)); then
  echo "################################################################" >&2
  echo "# CI IS RUNNING WITH EXPLICIT SKIPS: THIS WILL NOT BE A FULL PASS" >&2
  for skipped in "${CI_SKIPPED[@]}"; do
    echo "#   skipped: $skipped" >&2
  done
  echo "################################################################" >&2
fi

# Stop the local Worker. It runs in its own process group where setsid exists,
# so the whole group (wrangler and its workerd children) is signalled.
ci_stop_worker() {
  if [[ -n "$CI_WORKER_PID" ]]; then
    if ((CI_WORKER_GROUP)); then
      kill -TERM -- "-$CI_WORKER_PID" 2>/dev/null || true
    fi
    kill "$CI_WORKER_PID" 2>/dev/null || true
    for _ in 1 2 3 4 5 6 7 8 9 10; do
      kill -0 "$CI_WORKER_PID" 2>/dev/null || break
      sleep 1
    done
    if ((CI_WORKER_GROUP)); then
      kill -KILL -- "-$CI_WORKER_PID" 2>/dev/null || true
    fi
    kill -9 "$CI_WORKER_PID" 2>/dev/null || true
    wait "$CI_WORKER_PID" 2>/dev/null || true
    CI_WORKER_PID=""
  fi
}

# Scratch databases are dropped by name; the connection URL is read from the
# environment inside ci-support.mjs and never appears in a process argument.
ci_drop_scratch() {
  local name
  for name in ${CI_SCRATCH_NAMES[@]+"${CI_SCRATCH_NAMES[@]}"}; do
    node scripts/ci-support.mjs scratch-drop "$name" ||
      echo "CI: warning: scratch database $name was not dropped; drop it by hand (names starting with apex_ci_ are only ever created by this script)" >&2
  done
  CI_SCRATCH_NAMES=()
}

CI_BIN_DIR="$(mktemp -d)"
ci_cleanup() {
  local status=$?
  trap - EXIT
  set +e
  ci_stop_worker
  ci_drop_scratch
  rm -rf "$CI_BIN_DIR"
  if [[ -n "$CI_WORKER_LOG" ]]; then rm -f "$CI_WORKER_LOG"; fi
  if ((status != 0)); then
    echo "CI FAILED in stage: $CI_STAGE (exit $status)" >&2
  fi
  exit "$status"
}
trap ci_cleanup EXIT
corepack enable --install-directory "$CI_BIN_DIR"
export PATH="$CI_BIN_DIR:$PATH"

# Acceptance-only values. They are held in shell variables that are NOT
# exported, and are handed only to the commands that need them (the browser
# suites and the Worker) by ci_acceptance. Every other stage runs without
# them (ci_plain). Generated secrets live in memory only: never written to
# disk, printed or passed as an argument. Secrets you export yourself are
# validated, not replaced; the auth origin and the inquiry workspace must
# match the fixed port and the seeded fixtures, so a different value is
# rejected by the preflight.
ci_generate_secret() {
  node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("hex"))'
}
CI_AUTH_SECRET="${BETTER_AUTH_SECRET:-}"
CI_SHARE_SECRET="${PROPOSAL_SHARE_SECRET:-}"
if [[ -z "$CI_AUTH_SECRET" ]]; then
  CI_AUTH_SECRET="$(ci_generate_secret)"
  echo "CI: generated a disposable BETTER_AUTH_SECRET for this run (not stored)"
fi
if [[ -z "$CI_SHARE_SECRET" ]]; then
  CI_SHARE_SECRET="$(ci_generate_secret)"
  echo "CI: generated a disposable PROPOSAL_SHARE_SECRET for this run (not stored)"
fi
CI_AUTH_URL="${BETTER_AUTH_URL-http://127.0.0.1:3100}"
CI_TENANT="${APEX_INQUIRY_TENANT_ID-11111111-1111-4111-8111-111111111111}"
unset BETTER_AUTH_SECRET PROPOSAL_SHARE_SECRET BETTER_AUTH_URL APEX_INQUIRY_TENANT_ID

# Run a command without any acceptance variable (the stages that do not need them).
ci_plain() {
  "$@"
}
# Run a command with the acceptance variables (in a subshell: nothing leaks back).
ci_acceptance() {
  (
    export BETTER_AUTH_SECRET="$CI_AUTH_SECRET" PROPOSAL_SHARE_SECRET="$CI_SHARE_SECRET"
    export BETTER_AUTH_URL="$CI_AUTH_URL" APEX_INQUIRY_TENANT_ID="$CI_TENANT"
    "$@"
  )
}

# Preflight: fail fast, listing every problem, before any slow step.
ci_stage "preflight (environment)"
EARLY_CHECKS=(database env-files)
CI_PORTS=""
if ! ((SKIP_E2E)); then
  EARLY_CHECKS+=(acceptance-env)
  CI_PORTS="3100"
fi
if ! ((SKIP_WORKER)); then
  EARLY_CHECKS+=(symlink)
  CI_PORTS="${CI_PORTS:+$CI_PORTS,}3102"
fi
if [[ -n "$CI_PORTS" ]]; then EARLY_CHECKS+=("ports=$CI_PORTS"); fi
# The effective acceptance values are validated through a scoped environment.
ci_acceptance node scripts/ci-support.mjs check env
node scripts/ci-support.mjs check "${EARLY_CHECKS[@]}"

ci_tool_preflight() {
  local checks=() browsers=""
  if ! ((SKIP_E2E)); then
    browsers="chromium,firefox"
    if [[ "${PLAYWRIGHT_WEBKIT:-}" == "1" ]]; then browsers="$browsers,webkit"; fi
  elif ! ((SKIP_WORKER)); then
    browsers="chromium"
  fi
  if [[ -n "$browsers" ]]; then checks+=("browsers=$browsers"); fi
  if ! ((SKIP_WORKER)); then checks+=(worker-runtime); fi
  if ! ((SKIP_E2E && SKIP_WORKER)); then checks+=(database-server); fi
  if ((${#checks[@]} > 0)); then
    node scripts/ci-support.mjs check "${checks[@]}"
  fi
}

# Exit 0 with a closing line. A run with skips exits 0 too, but its line never
# says plain "PASSED": it says PASSED WITH EXPLICIT SKIPS and lists them.
ci_finish() {
  local what="$1" ran_all="$2" ran_skipped="$3"
  CI_STAGE="finished"
  echo
  if ((${#CI_SKIPPED[@]} > 0)); then
    echo "$what PASSED WITH EXPLICIT SKIPS: $(ci_skipped_names) ($ran_skipped; this is NOT a full pass)"
  else
    echo "$what PASSED ($ran_all)"
  fi
  exit 0
}

if ((PREFLIGHT_ONLY)); then
  ci_stage "preflight (tools)"
  ci_tool_preflight
  ci_finish "CI PREFLIGHT" "no stages were run" "no stages were run"
fi

ci_stage "install dependencies"
ci_plain pnpm install --frozen-lockfile

ci_stage "preflight (tools)"
ci_tool_preflight

# Cheap checks first.
ci_stage "lint"
ci_plain pnpm run lint
ci_stage "format check (changed files only)"
ci_plain pnpm run format:check
ci_stage "database migrations"
ci_plain pnpm --filter @apex/web db:migrate
ci_stage "typecheck"
ci_plain pnpm run typecheck
ci_stage "unit and integration tests"
ci_plain pnpm run test
ci_stage "build"
ci_plain pnpm run build
ci_stage "documentation guard"
bash scripts/test-check-docs.sh
bash scripts/check-docs.sh

# Slow acceptance suites. Each runs against its own freshly created and seeded
# scratch database (apex_ci_*) on the DATABASE_URL server, dropped afterwards:
# the public inquiry endpoint rate limits unidentified callers (30 per hour per
# database), so a reused database would make repeated runs fail.
ci_scratch_database() {
  local kind="$1" url
  ci_stage "$kind: scratch database"
  url="$(node scripts/ci-support.mjs scratch-create "$kind")"
  CI_SCRATCH_URL="$url"
  CI_SCRATCH_NAMES+=("${url##*/}")
  DATABASE_URL="$url" ci_plain pnpm --filter @apex/web db:migrate
  DATABASE_URL="$url" APEX_ALLOW_DEV_FIXTURES=1 ci_plain pnpm --filter @apex/web db:seed
}

# Wait until our own child answers the probe, or fail if it exits or times out.
# Liveness is checked with kill -0 on the shell's own pid, which is correct on
# Linux, macOS and Git Bash (where $! is an MSYS pid that Node cannot signal).
ci_wait_http() {
  local pid="$1" url="$2" status="$3" expected="$4" seconds="$5"
  local deadline=$((SECONDS + seconds))
  while ((SECONDS < deadline)); do
    if ! kill -0 "$pid" 2>/dev/null; then
      echo "CI: the process serving $url exited before it became ready" >&2
      return 1
    fi
    if node scripts/ci-support.mjs http-probe "$url" "$status" "$expected"; then
      return 0
    fi
    sleep 1
  done
  echo "CI: $url did not answer $status with the expected body within ${seconds}s" >&2
  return 1
}

if ((SKIP_E2E)); then
  echo "CI: SKIPPED Playwright application and marketing suites (APEX_CI_SKIP_E2E=1)"
else
  for suite in e2e marketing; do
    ci_scratch_database "$suite"
    ci_stage "playwright $suite suite"
    node scripts/ci-support.mjs check ports=3100
    DATABASE_URL="$CI_SCRATCH_URL" ci_acceptance pnpm --filter @apex/web "test:$suite"
    ci_drop_scratch
  done
fi

if ((SKIP_WORKER)); then
  echo "CI: SKIPPED Worker build and smoke (APEX_CI_SKIP_WORKER=1)"
else
  ci_stage "worker build (OpenNext Cloudflare)"
  # The build needs no database; DATABASE_URL is kept out of its environment.
  env -u DATABASE_URL pnpm --filter @apex/web build:worker
  ci_scratch_database worker
  ci_stage "worker smoke (wrangler dev --local)"
  node scripts/ci-support.mjs check ports=3102
  CI_WORKER_LOG="$(mktemp)"
  # The local Worker gets an allowlisted environment (nothing else from this
  # shell), set by export inside the subshell so no secret or connection string
  # appears in a process argument or a file. It reaches the scratch database
  # through the local Hyperdrive connection string; DATABASE_URL is not set.
  # setsid (where available) gives it its own process group for teardown.
  CI_SETSID=""
  if command -v setsid >/dev/null 2>&1; then CI_SETSID="setsid"; CI_WORKER_GROUP=1; fi
  (
    keep=" PATH HOME TMPDIR TEMP TMP USER LOGNAME LANG SYSTEMROOT USERPROFILE APPDATA LOCALAPPDATA "
    for name in $(compgen -e); do
      case "$keep" in *" $name "*) ;; *) unset "$name" 2>/dev/null || true ;; esac
    done
    export CLOUDFLARE_INCLUDE_PROCESS_ENV=true WRANGLER_SEND_METRICS=false
    export BETTER_AUTH_URL=http://127.0.0.1:3102 BETTER_AUTH_SECRET="$CI_AUTH_SECRET"
    export PROPOSAL_SHARE_SECRET="$CI_SHARE_SECRET" APEX_INQUIRY_TENANT_ID="$CI_TENANT"
    export CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE="$CI_SCRATCH_URL"
    cd apps/web
    exec ${CI_SETSID:+$CI_SETSID} node node_modules/wrangler/bin/wrangler.js dev --local --ip 127.0.0.1 --port 3102
  ) >"$CI_WORKER_LOG" 2>&1 &
  CI_WORKER_PID=$!
  if ! ci_wait_http "$CI_WORKER_PID" http://127.0.0.1:3102/api/operations 401 '"error"' 120; then
    # Wrangler hides variable values (verified) but lists their names, so the raw
    # log is not dumped; show only lines that look like errors.
    echo "CI: local Worker did not become ready; error lines from its log:" >&2
    grep -iE 'error|failed|EADDRINUSE|exited' "$CI_WORKER_LOG" | tail -n 15 | cut -c1-200 >&2 || true
    exit 1
  fi
  APEX_ALLOW_DEV_FIXTURES=1 ci_plain pnpm --filter @apex/web test:worker
  ci_stop_worker
  ci_drop_scratch
fi

ci_finish "CI" "all stages ran" "all other stages ran"
