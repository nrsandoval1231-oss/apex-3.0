#!/usr/bin/env bash
set -euo pipefail

# Prevent documentation sprawl without breaking the already-merged historical baseline.
# Compares new Markdown paths against the default branch. Requires main history to exist.
BASE_REF="${DOCS_BASE_REF:-origin/main}"
if ! git rev-parse --verify "$BASE_REF" >/dev/null 2>&1; then
  echo "Documentation guard: missing base ref $BASE_REF. Fetch origin/main before running." >&2
  exit 1
fi

mapfile -t added < <(git diff --name-only --diff-filter=A "$BASE_REF"...HEAD -- '*.md' '*.mdx')
violations=()
for file in "${added[@]}"; do
  case "$file" in
    AGENTS.md) ;;
    *) violations+=("$file") ;;
  esac
done

if (("${#violations[@]}" > 0)); then
  printf 'Documentation guard: new documentation files are blocked by default:\n' >&2
  printf '  %s\n' "${violations[@]}" >&2
  echo "Update existing canonical docs or obtain owner approval and revise this guard in a separate reviewed PR." >&2
  exit 1
fi

echo "Documentation guard: PASS (no unapproved new Markdown files)"
