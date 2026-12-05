#!/usr/bin/env bash
# Generator wrapper: $1 rendered prompt, $2 JSON user message. A generation_stage
# selects artifact.json for plan/review; ordinary and repair calls write case.json.
# Workspaces and retry siblings remain under EVAL_RUN_DIR for inspection.
# stdout is {"result":"<output JSON>"}; Claude usage stays in EVAL_STREAM_FILE.
set -euo pipefail
umask 077

SYSTEM_PROMPT_FILE="${1:-}"
USER_MESSAGE_FILE="${2:?missing user message file path}"
MODEL="${EVAL_MODEL:?EVAL_MODEL is not set: give the binding a model}"
WRAPPER_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
HELPER="$WRAPPER_DIR/../../../scripts/lib/generation-workspace.mjs"
WORKSPACE="$(node "$HELPER" allocate "$USER_MESSAGE_FILE")"
"$WRAPPER_DIR/../../generator-harness/setup-workspace.sh" "$WORKSPACE" >&2
node "$HELPER" prepare claude "$WORKSPACE" "$SYSTEM_PROMPT_FILE" "$USER_MESSAGE_FILE"
KICKOFF="$(cat "$WORKSPACE/kickoff.txt")"
STREAM_FILE="${EVAL_STREAM_FILE:-$WORKSPACE/claude.stream.jsonl}"
mkdir -p "$(dirname "$STREAM_FILE")"

cd "$WORKSPACE"
claude --print --output-format stream-json --verbose \
       --model "$MODEL" \
       --effort high \
       --tools "Read,Write,Edit,Bash" \
       --strict-mcp-config \
       --setting-sources "" \
       --disable-slash-commands \
       --no-session-persistence \
       --permission-mode auto \
       "$KICKOFF" \
       >"$STREAM_FILE" \
       2>"$WORKSPACE/claude.stderr.log"

node "$HELPER" finish claude "$WORKSPACE" "$STREAM_FILE"
