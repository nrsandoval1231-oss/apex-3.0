#!/usr/bin/env bash
# Exercises scripts/check-docs.sh against throwaway repositories: which
# changes the documentation guard blocks and which it allows.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TEMP_ROOT="$(mktemp -d)"
trap 'rm -rf "$TEMP_ROOT"' EXIT
GUARD="$TEMP_ROOT/check-docs.sh"
sed 's/\r$//' "$REPO_ROOT/scripts/check-docs.sh" >"$GUARD"

case_number=0
new_repo() {
  case_number=$((case_number + 1))
  REPO="$TEMP_ROOT/repo-$case_number"
  git init -q -b main "$REPO"
  git -C "$REPO" config user.name "Docs Guard Test"
  git -C "$REPO" config user.email "docs-guard-test@example.invalid"
  # Rename and copy detection must not depend on the caller's configuration.
  git -C "$REPO" config diff.renames false
  mkdir -p "$REPO/docs" "$REPO/apps/web/assets/fonts" "$REPO/src"
  printf '# Existing canonical document\n\nWith enough shared content to be detected as a rename source.\n' >"$REPO/docs/existing.md"
  printf 'export const value = 1;\n' >"$REPO/src/code.ts"
  git -C "$REPO" add -A
  git -C "$REPO" commit -q -m base
  git -C "$REPO" switch -q -c feature
}
commit_all() {
  git -C "$REPO" add -A
  git -C "$REPO" commit -q -m change
}
expect_blocked() {
  local what="$1" file="$2" output
  if output="$(cd "$REPO" && DOCS_BASE_REF=main bash "$GUARD" 2>&1)"; then
    echo "FAIL: the guard allowed $what" >&2
    exit 1
  fi
  if ! grep -Fq "  $file" <<<"$output"; then
    echo "FAIL: the guard blocked $what without naming $file:" >&2
    echo "$output" >&2
    exit 1
  fi
}
expect_allowed() {
  local what="$1" output
  if ! output="$(cd "$REPO" && DOCS_BASE_REF=main bash "$GUARD" 2>&1)"; then
    echo "FAIL: the guard blocked $what:" >&2
    echo "$output" >&2
    exit 1
  fi
}

new_repo
printf 'notes\n' >"$REPO/NEW.md"
commit_all
expect_blocked "an added Markdown file" NEW.md

new_repo
printf 'notes\n' >"$REPO/docs/Plan.MDX"
commit_all
expect_blocked "an added upper-case .MDX file" docs/Plan.MDX

for ext in rst adoc asciidoc txt markdown; do
  new_repo
  printf 'notes\n' >"$REPO/docs/notes.$ext"
  commit_all
  expect_blocked "an added .$ext file" "docs/notes.$ext"
done

new_repo
git -C "$REPO" mv docs/existing.md docs/renamed.md
commit_all
expect_blocked "a renamed Markdown file" docs/renamed.md

new_repo
cp "$REPO/docs/existing.md" "$REPO/docs/copy.md"
printf '\nEdited source.\n' >>"$REPO/docs/existing.md"
commit_all
expect_blocked "a copied Markdown file" docs/copy.md

new_repo
git -C "$REPO" mv src/code.ts src/handoff.md
commit_all
expect_blocked "a code file renamed to Markdown" src/handoff.md

new_repo
printf 'notes\n' >"$REPO/apps/web/assets/fonts/notes.txt"
commit_all
expect_blocked "a non-license text file under assets" apps/web/assets/fonts/notes.txt

new_repo
printf 'license\n' >"$REPO/LICENSE.txt"
commit_all
expect_blocked "a license text outside assets" LICENSE.txt

new_repo
printf 'license\n' >"$REPO/apps/web/assets/fonts/Inter-LICENSE.txt"
printf 'license\n' >"$REPO/apps/web/assets/fonts/OFL.txt"
commit_all
expect_allowed "license texts shipped with bundled assets"

new_repo
printf '# Agents\n' >"$REPO/AGENTS.md"
printf 'export const value = 2;\n' >"$REPO/src/code.ts"
printf 'export const other = 3;\n' >"$REPO/src/other.ts"
printf '\nAn edit to an existing document.\n' >>"$REPO/docs/existing.md"
commit_all
expect_allowed "AGENTS.md, code changes and edits to existing documents"

new_repo
git -C "$REPO" rm -q docs/existing.md
commit_all
expect_allowed "a deleted document"

echo "Documentation guard tests: PASS (added, renamed, copied and doc-like files blocked; asset licenses, AGENTS.md, edits and deletions allowed)"
