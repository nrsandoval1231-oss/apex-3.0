#!/usr/bin/env bash
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TEMP_ROOT="$(mktemp -d)"
trap 'rm -rf "$TEMP_ROOT"' EXIT

git init --bare "$TEMP_ROOT/remote.git" >/dev/null
git init -b main "$TEMP_ROOT/seed" >/dev/null
git -C "$TEMP_ROOT/seed" config user.name "CI Ref Test"
git -C "$TEMP_ROOT/seed" config user.email "ci-ref-test@example.invalid"
printf 'base\n' >"$TEMP_ROOT/seed/base.txt"
git -C "$TEMP_ROOT/seed" add base.txt
git -C "$TEMP_ROOT/seed" commit -m "seed base" >/dev/null
git -C "$TEMP_ROOT/seed" remote add origin "$TEMP_ROOT/remote.git"
git -C "$TEMP_ROOT/seed" push -u origin main >/dev/null
git -C "$TEMP_ROOT/seed" switch -c feature >/dev/null
printf 'code\n' >"$TEMP_ROOT/seed/code.ts"
git -C "$TEMP_ROOT/seed" add code.ts
git -C "$TEMP_ROOT/seed" commit -m "feature change" >/dev/null
git -C "$TEMP_ROOT/seed" push -u origin feature >/dev/null

# Stub package installation and builds, leaving scripts/ci.sh and the real
# documentation guard under test. The stub also records whether CI reached
# the expensive dependency steps.
mkdir -p "$TEMP_ROOT/stubs"
cat >"$TEMP_ROOT/stubs/corepack" <<'STUB'
#!/usr/bin/env bash
set -euo pipefail
if [[ "$1" == enable && "$2" == --install-directory ]]; then
  bin_dir="$3"
  cat >"$bin_dir/pnpm" <<'PNPM'
#!/usr/bin/env bash
set -euo pipefail
if baseline="$(git rev-parse --verify 'origin/main^{commit}' 2>/dev/null)"; then
  printf 'pnpm %s baseline=%s\n' "$*" "$baseline" >>"${CI_PNPM_LOG:?}"
else
  printf 'pnpm %s baseline=MISSING\n' "$*" >>"${CI_PNPM_LOG:?}"
fi
PNPM
  chmod +x "$bin_dir/pnpm"
  exit 0
fi
echo "Unexpected corepack invocation: $*" >&2
exit 2
STUB
chmod +x "$TEMP_ROOT/stubs/corepack"
export PATH="$TEMP_ROOT/stubs:$PATH"
export CI_PNPM_LOG="$TEMP_ROOT/pnpm.log"
# Database commands are stubbed: this value satisfies the explicit CI prerequisite.
export DATABASE_URL="postgres://localhost/apex_ci_ref_test"
# The browser suites and the Worker smoke need real browsers and a database server,
# which this test replaces with stubs. Skip them explicitly; ci.sh must say so.
export APEX_CI_SKIP_E2E=1 APEX_CI_SKIP_WORKER=1

# A true single-branch clone lacks origin/main. CI must fetch it, then pass the
# documentation guard after the package-manager commands (which are stubbed).
git clone --single-branch --branch feature "$TEMP_ROOT/remote.git" "$TEMP_ROOT/code-only" >/dev/null 2>&1
mkdir -p "$TEMP_ROOT/code-only/scripts"
sed 's/\r$//' "$REPO_ROOT/scripts/ci.sh" >"$TEMP_ROOT/code-only/scripts/ci.sh"
sed 's/\r$//' "$REPO_ROOT/scripts/check-docs.sh" >"$TEMP_ROOT/code-only/scripts/check-docs.sh"
sed 's/\r$//' "$REPO_ROOT/scripts/test-check-docs.sh" >"$TEMP_ROOT/code-only/scripts/test-check-docs.sh"
cp "$REPO_ROOT/scripts/ci-support.mjs" "$TEMP_ROOT/code-only/scripts/ci-support.mjs"
if git -C "$TEMP_ROOT/code-only" show-ref --verify --quiet refs/remotes/origin/main; then
  echo "Test setup error: single-branch clone already contains origin/main" >&2
  exit 1
fi
(cd "$TEMP_ROOT/code-only" && bash scripts/ci.sh)
git -C "$TEMP_ROOT/code-only" show-ref --verify --quiet refs/remotes/origin/main
if [[ "$(wc -l <"$CI_PNPM_LOG")" -ne 7 ]] || grep -Fq 'baseline=MISSING' "$CI_PNPM_LOG"; then
  echo "CI did not run all checks after resolving the documentation base" >&2
  exit 1
fi

# A shallow single-branch clone can fetch main but still lack the shared
# history needed by the guard. Fail before package commands and explain how to
# repair the checkout rather than silently weakening the comparison.
git clone --depth 1 --single-branch --branch feature "file://$TEMP_ROOT/remote.git" "$TEMP_ROOT/shallow" >/dev/null 2>&1
mkdir -p "$TEMP_ROOT/shallow/scripts"
sed 's/\r$//' "$REPO_ROOT/scripts/ci.sh" >"$TEMP_ROOT/shallow/scripts/ci.sh"
sed 's/\r$//' "$REPO_ROOT/scripts/check-docs.sh" >"$TEMP_ROOT/shallow/scripts/check-docs.sh"
sed 's/\r$//' "$REPO_ROOT/scripts/test-check-docs.sh" >"$TEMP_ROOT/shallow/scripts/test-check-docs.sh"
cp "$REPO_ROOT/scripts/ci-support.mjs" "$TEMP_ROOT/shallow/scripts/ci-support.mjs"
: >"$CI_PNPM_LOG"
if (cd "$TEMP_ROOT/shallow" && bash scripts/ci.sh 2>&1) >"$TEMP_ROOT/shallow.log"; then
  echo "CI accepted a shallow clone without a merge base" >&2
  exit 1
fi
grep -Fq "have no merge base; fetch complete history or deepen this shallow clone" "$TEMP_ROOT/shallow.log"
if [[ -s "$CI_PNPM_LOG" ]]; then
  echo "CI ran package commands before detecting the missing merge base" >&2
  exit 1
fi

# An added Markdown file remains blocked after the canonical ref is fetched.
git clone --single-branch --branch feature "$TEMP_ROOT/remote.git" "$TEMP_ROOT/docs-change" >/dev/null 2>&1
mkdir -p "$TEMP_ROOT/docs-change/scripts"
sed 's/\r$//' "$REPO_ROOT/scripts/ci.sh" >"$TEMP_ROOT/docs-change/scripts/ci.sh"
sed 's/\r$//' "$REPO_ROOT/scripts/check-docs.sh" >"$TEMP_ROOT/docs-change/scripts/check-docs.sh"
sed 's/\r$//' "$REPO_ROOT/scripts/test-check-docs.sh" >"$TEMP_ROOT/docs-change/scripts/test-check-docs.sh"
cp "$REPO_ROOT/scripts/ci-support.mjs" "$TEMP_ROOT/docs-change/scripts/ci-support.mjs"
git -C "$TEMP_ROOT/docs-change" config user.name "CI Ref Test"
git -C "$TEMP_ROOT/docs-change" config user.email "ci-ref-test@example.invalid"
printf 'unapproved\n' >"$TEMP_ROOT/docs-change/NEW.md"
git -C "$TEMP_ROOT/docs-change" add NEW.md
git -C "$TEMP_ROOT/docs-change" commit -m "add docs" >/dev/null
: >"$CI_PNPM_LOG"
if (cd "$TEMP_ROOT/docs-change" && bash scripts/ci.sh); then
  echo "Documentation guard accepted an unapproved Markdown file" >&2
  exit 1
fi
grep -Fq "pnpm install --frozen-lockfile" "$CI_PNPM_LOG"
if [[ "$(wc -l <"$CI_PNPM_LOG")" -ne 7 ]] || grep -Fq 'baseline=MISSING' "$CI_PNPM_LOG"; then
  echo "CI did not validate through the documentation guard against origin/main" >&2
  exit 1
fi

# An explicitly configured missing base fails closed before package commands.
git clone --single-branch --branch feature "$TEMP_ROOT/remote.git" "$TEMP_ROOT/bad-base" >/dev/null 2>&1
mkdir -p "$TEMP_ROOT/bad-base/scripts"
sed 's/\r$//' "$REPO_ROOT/scripts/ci.sh" >"$TEMP_ROOT/bad-base/scripts/ci.sh"
sed 's/\r$//' "$REPO_ROOT/scripts/check-docs.sh" >"$TEMP_ROOT/bad-base/scripts/check-docs.sh"
sed 's/\r$//' "$REPO_ROOT/scripts/test-check-docs.sh" >"$TEMP_ROOT/bad-base/scripts/test-check-docs.sh"
cp "$REPO_ROOT/scripts/ci-support.mjs" "$TEMP_ROOT/bad-base/scripts/ci-support.mjs"
: >"$CI_PNPM_LOG"
before_lines="$(wc -l <"$CI_PNPM_LOG")"
if (cd "$TEMP_ROOT/bad-base" && DOCS_BASE_REF=origin/missing bash scripts/ci.sh 2>&1) >"$TEMP_ROOT/bad-base.log"; then
  echo "CI accepted a missing configured documentation base" >&2
  exit 1
fi
grep -Fq "configured documentation base ref 'origin/missing' is missing" "$TEMP_ROOT/bad-base.log"
after_lines="$(wc -l <"$CI_PNPM_LOG")"
if [[ "$before_lines" != "$after_lines" ]]; then
  echo "CI ran package commands with a missing configured documentation base" >&2
  exit 1
fi

echo "CI ref tests: PASS (single-branch fetch, shallow-history failure, documentation rejection, missing custom base)"
