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

# Documentation-like files: Markdown variants, reStructuredText, AsciiDoc and
# plain text. Pathspecs are case-insensitive, so README.MD and NOTES.TXT match.
doc_pathspecs=(
  ':(icase,glob)**/*.md'
  ':(icase,glob)**/*.mdx'
  ':(icase,glob)**/*.markdown'
  ':(icase,glob)**/*.rst'
  ':(icase,glob)**/*.adoc'
  ':(icase,glob)**/*.asciidoc'
  ':(icase,glob)**/*.txt'
)

# A = added, C = copied, R = renamed (listed under the new name). A renamed or
# copied document is a new documentation file too. Rename detection is forced
# on so the result does not depend on the caller's diff.renames setting.
# Capture exit status: process substitution masks failed git diff calls.
if ! added_text=$(git -c core.quotePath=false diff --name-only --no-ext-diff --find-renames --diff-filter=ACR "${range[@]}" -- "${doc_pathspecs[@]}"); then
  echo "Documentation guard: git diff failed" >&2
  exit 1
fi

shopt -s nocasematch
violations=()
while IFS= read -r file; do
  [[ -n "$file" ]] || continue
  case "$file" in
    AGENTS.md) ;;
    # Third-party license texts that ship with bundled assets (fonts, images).
    assets/*.txt | */assets/*.txt)
      case "${file##*/}" in
        *license*.txt | *licence*.txt | ofl.txt) ;;
        *) violations+=("$file") ;;
      esac
      ;;
    *) violations+=("$file") ;;
  esac
done <<< "$added_text"
shopt -u nocasematch

if (("${#violations[@]}" > 0)); then
  printf 'Documentation guard: new, renamed or copied documentation files are blocked:\n' >&2
  printf '  %s\n' "${violations[@]}" >&2
  echo "Update an existing canonical document or obtain owner approval." >&2
  exit 1
fi

echo "Documentation guard: PASS (no unapproved new, renamed or copied documentation files)"
