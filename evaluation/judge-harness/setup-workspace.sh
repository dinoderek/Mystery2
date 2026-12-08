#!/usr/bin/env bash
# Build a one-shot judge workspace at <target-dir> for <dimension-id>, which
# judges a clue-graph case.
#
# Layout (after success):
#   <target-dir>/
#     CLAUDE.md                          (copied from template/clue-graph/)
#     README.md                          (copied)
#     dimension-id                       (written: contains <dimension-id>)
#     dimension.md                       (the brief, assembled)
#     prompts/judge-system.md            (written: the repo's preamble, assembled)
#     schema/output-schema.ts            (symlink -> repo)
#     scripts/validate-judge-output.ts  (symlink -> repo)
#
# The wrapper then writes case.json (player_view.json for the step judge,
# routes.json for soundness) and context.json before invoking claude. The agent writes verdict.json.

set -euo pipefail

if [[ $# -ne 2 ]]; then
  echo "usage: $0 <target-dir> <dimension-id>" >&2
  exit 1
fi

TARGET="$1"
DIM_ID="$2"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
TEMPLATE_DIR="$SCRIPT_DIR/template"
PREAMBLE="$REPO_ROOT/evaluation/prompts/clue-graph-judge-system.md"
INSTRUCTIONS="$TEMPLATE_DIR/clue-graph/CLAUDE.md"

# Map dim-id to the on-disk filename for its definition / schema. Dimension
# ids use underscores; their files use kebab-case (e.g. cg_soundness ->
# cg-soundness), the same files its registry entry names. Derived
# generically so a new dimension needs no edit here: only its <slug>.md +
# <slug>.schema.ts + a registry entry (evaluation/core/registry.ts).
DIM_FILE_SLUG="${DIM_ID//_/-}"
if [[ ! -f "$REPO_ROOT/evaluation/dimensions/${DIM_FILE_SLUG}.md" ]]; then
  echo "unknown dimension id: $DIM_ID (no evaluation/dimensions/${DIM_FILE_SLUG}.md)" >&2
  exit 1
fi

if [[ -e "$TARGET" ]]; then
  echo "refusing to overwrite existing workspace: $TARGET" >&2
  exit 2
fi

mkdir -p "$TARGET/prompts" "$TARGET/schema" "$TARGET/scripts"

# Static files from the template
cp "$INSTRUCTIONS" "$TARGET/CLAUDE.md"
cp "$TEMPLATE_DIR/README.md" "$TARGET/README.md"
printf '%s\n' "$DIM_ID" > "$TARGET/dimension-id"

# The preamble as the judge is sent it, its shared fragments put in
node "$REPO_ROOT/scripts/assemble-prompt.mjs" "$PREAMBLE" > "$TARGET/prompts/judge-system.md"

# The brief as the judge is sent it, its principles put in
node "$REPO_ROOT/scripts/assemble-prompt.mjs" "$REPO_ROOT/evaluation/dimensions/${DIM_FILE_SLUG}.md" > "$TARGET/dimension.md"

# Symlinks to authoritative artifacts in the repo
ln -s "$REPO_ROOT/evaluation/dimensions/${DIM_FILE_SLUG}.schema.ts" \
      "$TARGET/schema/output-schema.ts"
ln -s "$REPO_ROOT/evaluation/judge-harness/scripts/validate-judge-output.ts" \
      "$TARGET/scripts/validate-judge-output.ts"

echo "judge workspace ready: $TARGET ($DIM_ID)"
