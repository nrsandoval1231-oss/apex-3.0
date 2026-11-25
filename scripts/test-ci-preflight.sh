#!/usr/bin/env bash
# Tests the prerequisite checks and explicit-skip reporting of scripts/ci.sh
# without running any slow stage: the package manager is a stub that only logs.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TEMP_ROOT="$(mktemp -d)"
LISTENER_PID=""
cleanup() {
  if [[ -n "$LISTENER_PID" ]]; then kill "$LISTENER_PID" 2>/dev/null || true; fi
  rm -rf "$TEMP_ROOT"
}
trap cleanup EXIT

fail() {
  echo "FAIL: $*" >&2
  exit 1
}

# A throwaway repository holding copies of the scripts under test. origin/main
# points at the single commit, so the documentation base logic is satisfied.
WORK="$TEMP_ROOT/work"
git init -q -b main "$WORK"
git -C "$WORK" config user.name "CI Preflight Test"
git -C "$WORK" config user.email "ci-preflight-test@example.invalid"
mkdir -p "$WORK/scripts"
for script in ci.sh check-docs.sh test-check-docs.sh ci-support.mjs; do
  sed 's/\r$//' "$REPO_ROOT/scripts/$script" >"$WORK/scripts/$script"
done
printf 'base\n' >"$WORK/base.txt"
git -C "$WORK" add base.txt
git -C "$WORK" commit -q -m "base"
git -C "$WORK" update-ref refs/remotes/origin/main HEAD

# Stub corepack/pnpm: record every invocation, do nothing else.
mkdir -p "$TEMP_ROOT/stubs"
cat >"$TEMP_ROOT/stubs/corepack" <<'STUB'
#!/usr/bin/env bash
set -euo pipefail
if [[ "$1" == enable && "$2" == --install-directory ]]; then
  cat >"$3/pnpm" <<'PNPM'
#!/usr/bin/env bash
printf 'pnpm %s\n' "$*" >>"${CI_PNPM_LOG:?}"
printf 'pnpm %s | auth_secret=%s auth_url=%s share=%s tenant=%s\n' "$*" "${BETTER_AUTH_SECRET:+set}" "${BETTER_AUTH_URL:+set}" "${PROPOSAL_SHARE_SECRET:+set}" "${APEX_INQUIRY_TENANT_ID:+set}" >>"${CI_PNPM_ENV_LOG:?}"
PNPM
  chmod +x "$3/pnpm"
  exit 0
fi
exit 2
STUB
chmod +x "$TEMP_ROOT/stubs/corepack"
export PATH="$TEMP_ROOT/stubs:$PATH"
export CI_PNPM_LOG="$TEMP_ROOT/pnpm.log"
export CI_PNPM_ENV_LOG="$TEMP_ROOT/pnpm-env.log"

# Run ci.sh with a clean slate of CI-related variables plus the given overrides
# ("NAME=value" arguments). Output goes to $TEMP_ROOT/out.log; the status is
# returned.
run_ci() {
  : >"$CI_PNPM_LOG"
  : >"$CI_PNPM_ENV_LOG"
  (
    cd "$WORK"
    unset DATABASE_URL BETTER_AUTH_SECRET BETTER_AUTH_URL PROPOSAL_SHARE_SECRET \
      APEX_INQUIRY_TENANT_ID APEX_CI_SKIP_E2E APEX_CI_SKIP_WORKER \
      APEX_CI_PREFLIGHT_ONLY PLAYWRIGHT_REUSE_SERVER
    export DATABASE_URL="postgres://localhost/apex_ci_preflight_test"
    for assignment in "$@"; do
      if [[ "$assignment" == *=* ]]; then
        export "$assignment"
      else
        unset "$assignment"
      fi
    done
    bash scripts/ci.sh
  ) >"$TEMP_ROOT/out.log" 2>&1
}

expect_failure() {
  local description="$1" expected="$2"
  shift 2
  if run_ci "$@"; then
    cat "$TEMP_ROOT/out.log" >&2
    fail "$description: ci.sh succeeded but must fail"
  fi
  if ! grep -Fq -- "$expected" "$TEMP_ROOT/out.log"; then
    cat "$TEMP_ROOT/out.log" >&2
    fail "$description: expected message not found: $expected"
  fi
  if [[ -s "$CI_PNPM_LOG" ]]; then
    fail "$description: package commands ran before the prerequisite failure"
  fi
}

BOTH_SKIPS=(APEX_CI_SKIP_E2E=1 APEX_CI_SKIP_WORKER=1)

# Database guard semantics are preserved and checked before any package command.
expect_failure "missing DATABASE_URL" \
  "DATABASE_URL must point to a disposable local PostgreSQL database" \
  DATABASE_URL "${BOTH_SKIPS[@]}"
expect_failure "non-loopback database" "is not a loopback host" \
  DATABASE_URL=postgres://db.example.invalid/apex "${BOTH_SKIPS[@]}"
expect_failure "driver query override" \
  "PostgreSQL URL without driver query overrides" \
  "DATABASE_URL=postgres://localhost/apex?host=example.invalid" "${BOTH_SKIPS[@]}"
expect_failure "non-PostgreSQL URL" \
  "PostgreSQL URL without driver query overrides" \
  DATABASE_URL=https://localhost/apex "${BOTH_SKIPS[@]}"

# Acceptance environment.
expect_failure "short auth secret" \
  "BETTER_AUTH_SECRET must be at least 32 characters (got 5)" \
  BETTER_AUTH_SECRET=short "${BOTH_SKIPS[@]}"
expect_failure "reused secret" \
  "PROPOSAL_SHARE_SECRET must differ from BETTER_AUTH_SECRET" \
  BETTER_AUTH_SECRET=0123456789abcdef0123456789abcdef \
  PROPOSAL_SHARE_SECRET=0123456789abcdef0123456789abcdef "${BOTH_SKIPS[@]}"
expect_failure "wrong auth origin" "BETTER_AUTH_URL must be http://127.0.0.1:3100" \
  BETTER_AUTH_URL=https://example.invalid "${BOTH_SKIPS[@]}"
expect_failure "wrong inquiry workspace" \
  "APEX_INQUIRY_TENANT_ID must be the seeded fixture workspace" \
  APEX_INQUIRY_TENANT_ID=22222222-2222-4222-8222-222222222222 "${BOTH_SKIPS[@]}"
expect_failure "server reuse" "PLAYWRIGHT_REUSE_SERVER=1 is set" \
  PLAYWRIGHT_REUSE_SERVER=1 APEX_CI_SKIP_WORKER=1

# Skips are explicit: only the value 1 is accepted.
expect_failure "ambiguous skip value" \
  "APEX_CI_SKIP_E2E must be unset or exactly 1 (it is 'yes')" \
  APEX_CI_SKIP_E2E=yes

# Explicit skips print a banner first and a closing line that is not "PASSED".
run_ci "${BOTH_SKIPS[@]}" || {
  cat "$TEMP_ROOT/out.log" >&2
  fail "a run with both explicit skips and a valid environment must pass"
}
head -n 1 "$TEMP_ROOT/out.log" | grep -Fq "####" || fail "skip banner is not the first output"
grep -Fq "CI IS RUNNING WITH EXPLICIT SKIPS: THIS WILL NOT BE A FULL PASS" "$TEMP_ROOT/out.log" ||
  fail "skip banner missing"
grep -Fq "skipped: Playwright application and marketing suites and local app smokes (APEX_CI_SKIP_E2E=1)" "$TEMP_ROOT/out.log" ||
  fail "e2e skip not listed in the banner"
grep -Fq "skipped: Worker build and smokes (APEX_CI_SKIP_WORKER=1)" "$TEMP_ROOT/out.log" ||
  fail "worker skip not listed in the banner"
[[ "$(tail -n 1 "$TEMP_ROOT/out.log")" == "CI PASSED WITH EXPLICIT SKIPS: e2e, marketing, app smokes, worker (all other stages ran; this is NOT a full pass)" ]] ||
  fail "closing line does not report the explicit skips"
if grep -Eq '^CI PASSED \(' "$TEMP_ROOT/out.log"; then
  fail "a skipped run printed the full-pass line"
fi
for expected in "pnpm run lint" "pnpm run format:check" "pnpm run typecheck" "pnpm run test" "pnpm run build"; do
  grep -Fxq "$expected" "$CI_PNPM_LOG" || fail "stage did not run: $expected"
done
# Lint and formatting run before the migrations, tests and build.
[[ "$(grep -n 'run lint' "$CI_PNPM_LOG" | cut -d: -f1)" -lt "$(grep -n 'run test' "$CI_PNPM_LOG" | cut -d: -f1)" ]] ||
  fail "lint did not run before the tests"

# Acceptance-only variables never reach the plain stages, even if exported.
run_ci "${BOTH_SKIPS[@]}" BETTER_AUTH_SECRET=0123456789abcdef0123456789abcdef \
  PROPOSAL_SHARE_SECRET=fedcba9876543210fedcba9876543210 || {
  cat "$TEMP_ROOT/out.log" >&2
  fail "valid caller-supplied acceptance secrets must be accepted"
}
grep -q 'auth_secret=set\|auth_url=set\|share=set\|tenant=set' "$CI_PNPM_ENV_LOG" &&
  fail "an acceptance variable leaked into a non-acceptance stage"
[[ "$(wc -l <"$CI_PNPM_ENV_LOG")" -gt 0 ]] || fail "environment log is empty"

# Local environment files would override what ci.sh passes: refuse them.
printf 'X=1\n' >"$WORK/.env.local"
expect_failure "root env file" "local environment files exist" "${BOTH_SKIPS[@]}"
rm "$WORK/.env.local"
mkdir -p "$WORK/apps/web"
printf 'X=1\n' >"$WORK/apps/web/.dev.vars"
expect_failure "wrangler vars file" "apps/web/.dev.vars" "${BOTH_SKIPS[@]}"
rm "$WORK/apps/web/.dev.vars"
printf 'X=1\n' >"$WORK/.env.example"
run_ci "${BOTH_SKIPS[@]}" || fail ".env.example must not block the run"
rm "$WORK/.env.example"

# One skip alone is reported as exactly that skip, and the other stage still
# needs its prerequisites (the preflight stops before any package command).
run_ci APEX_CI_SKIP_WORKER=1 APEX_CI_PREFLIGHT_ONLY=1 PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/nonexistent/chromium >/dev/null 2>&1 &&
  fail "a missing browser must fail the preflight"
grep -Fq "PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH points to a missing file" "$TEMP_ROOT/out.log" ||
  fail "missing Chromium executable is not reported precisely"
[[ ! -s "$CI_PNPM_LOG" ]] || fail "package commands ran during a preflight failure"

# Preflight-only mode stops after the checks.
run_ci "${BOTH_SKIPS[@]}" APEX_CI_PREFLIGHT_ONLY=1 || fail "preflight-only run failed"
[[ "$(tail -n 1 "$TEMP_ROOT/out.log")" == "CI PREFLIGHT PASSED WITH EXPLICIT SKIPS: e2e, marketing, app smokes, worker (no stages were run; this is NOT a full pass)" ]] ||
  fail "preflight-only closing line is wrong"
[[ ! -s "$CI_PNPM_LOG" ]] || fail "preflight-only mode ran package commands"

# The individual checks, run directly against the real repository.
cd "$REPO_ROOT"
check_fails() {
  local description="$1" expected="$2"
  shift 2
  if "$@" >"$TEMP_ROOT/check.log" 2>&1; then
    cat "$TEMP_ROOT/check.log" >&2
    fail "$description: check passed but must fail"
  fi
  grep -Fq -- "$expected" "$TEMP_ROOT/check.log" || {
    cat "$TEMP_ROOT/check.log" >&2
    fail "$description: expected message not found: $expected"
  }
}
if [[ -d apps/web/node_modules/@playwright ]]; then
  PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH="$TEMP_ROOT/missing-chromium" \
    check_fails "missing Chromium" "Playwright chromium cannot start" \
    node scripts/ci-support.mjs check browsers=chromium
  grep -Fq "playwright install chromium" "$TEMP_ROOT/check.log" ||
    fail "missing browser message lacks the install command"
else
  echo "NOTE: dependencies are not installed; skipping the browser launch check" >&2
fi
printf 'x' >"$TEMP_ROOT/a-file"
check_fails "symlink probe" "cannot create symbolic links" \
  node scripts/ci-support.mjs check "symlink=$TEMP_ROOT/a-file/blocked"
grep -Fq "APEX_CI_SKIP_WORKER=1" "$TEMP_ROOT/check.log" || fail "symlink message lacks the explicit skip hint"
check_fails "refuse foreign drop" "refusing to drop a database that ci.sh did not create" \
  node scripts/ci-support.mjs scratch-drop apex_dev
node -e 'const s=require("net").createServer().listen(0,"127.0.0.1",()=>{console.log(s.address().port)});setTimeout(()=>{},60000)' >"$TEMP_ROOT/port" &
LISTENER_PID=$!
for _ in $(seq 1 50); do [[ -s "$TEMP_ROOT/port" ]] && break; sleep 0.1; done
BUSY_PORT="$(tr -d '\r\n' <"$TEMP_ROOT/port")"
check_fails "busy port" "127.0.0.1:$BUSY_PORT is not available" \
  node scripts/ci-support.mjs check "ports=$BUSY_PORT"

# A listener on another interface still counts: the check also tries to connect.
node -e 'const s=require("net").createServer().listen(0,"127.0.0.1",()=>{console.log(s.address().port)});setTimeout(()=>{},60000)' >"$TEMP_ROOT/port2" &
LISTENER2_PID=$!
for _ in $(seq 1 50); do [[ -s "$TEMP_ROOT/port2" ]] && break; sleep 0.1; done
check_fails "port with a listener" "is not available" \
  node scripts/ci-support.mjs check "ports=$(tr -d '\r\n' <"$TEMP_ROOT/port2"),$BUSY_PORT"
kill "$LISTENER2_PID" 2>/dev/null || true

# ci_wait_http (extracted from ci.sh) must track the shell's own child pid. On Git
# Bash the pid of a background job is an MSYS pid that Node cannot signal, so
# liveness is checked with kill -0 in the shell.
eval "$(sed -n '/^ci_wait_http() {/,/^}/p' scripts/ci.sh)"
SERVER_JS='const s=require("http").createServer((q,r)=>{r.statusCode=401;r.end(JSON.stringify({error:"unauthorized"}))}).listen(0,"127.0.0.1",()=>{console.log(s.address().port)});setTimeout(()=>{},60000)'
node -e "$SERVER_JS" >"$TEMP_ROOT/http-port" &
HTTP_PID=$!
for _ in $(seq 1 50); do [[ -s "$TEMP_ROOT/http-port" ]] && break; sleep 0.1; done
HTTP_PORT="$(tr -d '\r\n' <"$TEMP_ROOT/http-port")"
ci_wait_http "$HTTP_PID" "http://127.0.0.1:$HTTP_PORT/x" 401 '"error"' 20 ||
  fail "ci_wait_http did not see a live, answering child"
if ci_wait_http "$HTTP_PID" "http://127.0.0.1:$HTTP_PORT/x" 200 '"error"' 3 2>"$TEMP_ROOT/wait.err"; then
  fail "ci_wait_http accepted the wrong status"
fi
grep -Fq "did not answer 200" "$TEMP_ROOT/wait.err" || fail "timeout message missing"
if ci_wait_http "$HTTP_PID" "http://127.0.0.1:$HTTP_PORT/x" 401 'not-in-body' 3 2>/dev/null; then
  fail "ci_wait_http accepted a response without the expected body"
fi
kill "$HTTP_PID" 2>/dev/null || true
wait "$HTTP_PID" 2>/dev/null || true
if ci_wait_http "$HTTP_PID" "http://127.0.0.1:$HTTP_PORT/x" 401 '"error"' 10 2>"$TEMP_ROOT/wait.err"; then
  fail "ci_wait_http succeeded after the child exited"
fi
grep -Fq "exited before it became ready" "$TEMP_ROOT/wait.err" || fail "exit message missing"

echo "CI preflight tests: PASS (database guards, acceptance environment and scoping, env files, explicit skips, missing browser, symlink probe, busy port, wait helper)"
