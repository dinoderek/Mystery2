#!/usr/bin/env bash
# Tool-enabled counterpart of claude-generate.sh. Each call gets a fresh local
# workspace; Codex may read inputs, write its artifact, and validate complete cases.
# Account authentication is reused, but user config, hooks, plugins and apps are off.
set -euo pipefail
umask 077

SYSTEM_PROMPT_FILE="${1:-}"
USER_MESSAGE_FILE="${2:?missing user message file path}"
MODEL="${EVAL_MODEL:?EVAL_MODEL is not set: give the binding a model}"
EFFORT="${3:-high}"
WRAPPER_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
HELPER="$WRAPPER_DIR/../../../scripts/lib/generation-workspace.mjs"
WORKSPACE="$(node "$HELPER" allocate "$USER_MESSAGE_FILE")"
"$WRAPPER_DIR/../../generator-harness/setup-workspace.sh" "$WORKSPACE" >&2
node "$HELPER" prepare codex "$WORKSPACE" "$SYSTEM_PROMPT_FILE" "$USER_MESSAGE_FILE"
KICKOFF="$(cat "$WORKSPACE/kickoff.txt")"
STREAM_FILE="${EVAL_STREAM_FILE:-$WORKSPACE/codex.stream.jsonl}"
mkdir -p "$(dirname "$STREAM_FILE")"

STATUS=0
(
  cd "$WORKSPACE"
  exec codex exec --model "$MODEL" --ephemeral --skip-git-repo-check \
    --sandbox workspace-write --ignore-user-config --ignore-rules \
    --disable apps --disable plugins --disable hooks --disable multi_agent \
    --disable multi_agent_v2 --disable browser_use --disable computer_use \
    -c 'approval_policy="never"' -c 'web_search="disabled"' \
    -c 'sandbox_workspace_write.network_access=false' -c 'project_doc_max_bytes=0' \
    -c "model_reasoning_effort=\"$EFFORT\"" \
    -c "model_instructions_file=$WORKSPACE/codex-instructions.md" \
    -c "sqlite_home=$WORKSPACE" \
    --json --output-last-message "$WORKSPACE/codex-answer.txt" "$KICKOFF"
) >"$STREAM_FILE" 2>"$WORKSPACE/codex.stderr.log" || STATUS=$?

node "$HELPER" finish codex "$WORKSPACE" "$STREAM_FILE" "$STATUS"
