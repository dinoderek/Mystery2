#!/usr/bin/env bash
# One isolated Codex call. Stdout is the envelope read by the eval bindings.
set -euo pipefail
umask 077

SYSTEM_FILE="${1:?missing system prompt file}"
USER_FILE="${2:?missing user message file}"
MODEL="${EVAL_MODEL:?EVAL_MODEL is not set: give the binding a model}"
EFFORT="${3:-}"
WORK_DIR="$(mktemp -d "${TMPDIR:-/tmp}/mystery-codex.XXXXXX")"
trap 'rm -rf -- "$WORK_DIR"' EXIT
STREAM="${EVAL_STREAM_FILE:-$WORK_DIR/events.jsonl}"

cat "$SYSTEM_FILE" > "$WORK_DIR/instructions"
# Eval schemas allow optional fields. Keep their validation in the caller.
if [[ -n "${EVAL_JSON_SCHEMA_FILE:-}" ]]; then
  printf '\n\nReturn JSON matching this schema:\n' >> "$WORK_DIR/instructions"
  cat "$EVAL_JSON_SCHEMA_FILE" >> "$WORK_DIR/instructions"
fi

STATUS=0
(
  cd "$WORK_DIR"
  set --
  if [[ -n "$EFFORT" ]]; then
    set -- -c "model_reasoning_effort=\"$EFFORT\""
  fi
  exec codex exec --model "$MODEL" --ephemeral --skip-git-repo-check --sandbox read-only \
    --ignore-user-config --ignore-rules --disable shell_tool --disable apps --disable plugins --disable hooks \
    -c 'approval_policy="never"' -c 'web_search="disabled"' -c 'project_doc_max_bytes=0' \
    -c "model_instructions_file=$WORK_DIR/instructions" -c "sqlite_home=$WORK_DIR" \
    "$@" --json --output-last-message "$WORK_DIR/answer" -
) < "$USER_FILE" > "$STREAM" || STATUS=$?

node --input-type=module - "$WORK_DIR/answer" "$STREAM" "$STATUS" <<'NODE'
import fs from "node:fs";

const [answerFile, streamFile, status] = process.argv.slice(2);
const events = fs.readFileSync(streamFile, "utf8").split("\n").flatMap((line) => {
  if (!line.trim()) return [];
  try { return [JSON.parse(line)]; } catch { return []; } // A stopped CLI can leave a partial event.
});

if (status !== "0") {
  const failure = events.findLast((event) => event.type === "turn.failed" || event.type === "error");
  const message = failure?.error?.message ?? failure?.message;
  if (message) console.error(message);
  process.exit(Number(status));
}

let result = fs.readFileSync(answerFile, "utf8").trim();
if (!result) throw new Error("Codex returned an empty answer");
let structured;
if (process.env.EVAL_OUTPUT_FORMAT !== "text") {
  result = result.replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, "$1");
  try { structured = JSON.parse(result); } catch { /* The caller validates structured replies. */ }
}

const usage = events.findLast((event) => event.type === "turn.completed")?.usage;
const cached = usage?.cached_input_tokens ?? 0;
const written = usage?.cache_write_input_tokens ?? 0;
console.log(JSON.stringify({
  result,
  structured_output: structured,
  modelUsage: { [process.env.EVAL_MODEL]: { outputTokens: usage?.output_tokens ?? 0 } },
  usage: usage && {
    input_tokens: usage.input_tokens - cached - written,
    cache_read_input_tokens: cached,
    cache_creation_input_tokens: written,
    output_tokens: usage.output_tokens,
  },
}));
NODE
