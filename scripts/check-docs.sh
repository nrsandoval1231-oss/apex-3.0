#!/usr/bin/env bash
set -euo pipefail

# Compare against main on PRs, and the actual before/after revisions on pushes.
BASE_REF="${DOCS_BASE_REF:-origin/main}"
HEAD_REF="${DOCS_HEAD_REF:-HEAD}"
MODE="${DOCS_COMPARE_MODE:-pr}"

for ref in "$BASE_REF" "$HEAD_REF"; do
  if ! git rev-parse --verify "$ref^{commit}" >/dev/null 2>&1; then
    echo "Documentation guard: missing commit ref $ref" >&2
    exit 1
  fi
done

if [[ "$MODE" == "push" ]]; then
  range=("$BASE_REF" "$HEAD_REF")
elif [[ "$MODE" == "pr" ]]; then
  range=("$BASE_REF...$HEAD_REF")
else
  echo "Documentation guard: invalid comparison mode $MODE" >&2
  exit 1
fi

# Capture exit status: process substitution masks failed git diff calls.
if ! added_text=$(git diff --name-only --diff-filter=A "${range[@]}" -- ':(icase,glob)**/*.md' ':(icase,glob)**/*.mdx' ':(icase,glob)**/*.markdown'); then
  echo "Documentation guard: git diff failed" >&2
  exit 1
fi

violations=()
while IFS= read -r file; do
  [[ -n "$file" ]] || continue
  case "$file" in
    AGENTS.md) ;;
    *) violations+=("$file") ;;
  esac
done <<< "$added_text"

if (("${#violations[@]}" > 0)); then
  printf 'Documentation guard: new documentation files are blocked:\n' >&2
  printf '  %s\n' "${violations[@]}" >&2
  echo "Update an existing canonical document or obtain owner approval." >&2
  exit 1
fi

echo "Documentation guard: PASS (no unapproved new Markdown files)"
