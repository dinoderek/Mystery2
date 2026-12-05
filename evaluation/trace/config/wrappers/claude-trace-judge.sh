#!/usr/bin/env bash
# Wrapper invoked by the trace-evaluation pipeline for the game judges.
#
# Contract with the pipeline:
#   $1 — path to the system prompt every judge of the game shares: the
#        preamble (judge-system.md), then the case and the game as JSON
#        (evaluation/core/judge-prompt-shared.ts)
#   $2 — path to the user message, text: the judge's brief, output JSON
#        schema and context, then a last line naming the judge
#
#   stdout — { "result": "<verdict-json-string>" } so the pipeline's default
#            extract_path "result" selects the verdict, then JSON-parses and
#            validates it against the dimension's Zod schema.
#
# Unlike the blueprint judge wrapper, this is a single-shot call: the two
# prompts carry the dimension contract and the authoritative output schema,
# so no agent workspace is needed. Swap this script (or point
# the game-judge binding in evaluation/config.json at your own) to bind a different LLM CLI.
#
# We run with stream-json so the pipeline can tail the live event stream from
# $STREAM_FILE (the pipeline sets EVAL_STREAM_FILE to a tailable
# logs/<step>.stream.jsonl). Because there is no disk artifact, we recover the
# assistant's final text — the verdict JSON — from the stream's last
# type:"result" event and re-emit it in the { result } envelope.
#
# `--system-prompt` replaces Claude Code's own system prompt instead of
# appending to it, and the remaining flags keep out its tools, MCP servers and
# settings, which include this repo's CLAUDE.md. The CLI still adds a short
# environment note (date, working directory, model). Because user settings are
# skipped too, a login configured only in settings.json (apiKeyHelper, Bedrock or
# Vertex env) is not picked up. The runtime harness wrapper
# (evaluation/runtime/config/wrappers/claude-runtime.sh) uses the same flags.

set -euo pipefail

SYSTEM_PROMPT_FILE="${1:?missing system prompt file path}"
USER_MESSAGE_FILE="${2:?missing user message file path}"

STREAM_FILE="${EVAL_STREAM_FILE:-${TMPDIR:-/tmp}/claude-trace-judge.$$.jsonl}"
mkdir -p "$(dirname "$STREAM_FILE")"

# The model is EVAL_MODEL, which the evaluation core sets from the binding;
# the wrapper stops when it is unset.
claude --print \
       --output-format stream-json --verbose \
       --model "${EVAL_MODEL:?EVAL_MODEL is not set: give the binding a model}" \
       --system-prompt "$(cat "$SYSTEM_PROMPT_FILE")" \
       --tools "" \
       --strict-mcp-config \
       --setting-sources "" \
       --no-session-persistence \
       < "$USER_MESSAGE_FILE" \
       > "$STREAM_FILE"

# Recover the verdict from the stream's final result event and re-emit the
# pipeline's { result } envelope (claude's stderr is left to flow to the
# pipeline's per-step stderr log).
node -e '
  const fs = require("fs");
  const lines = fs.readFileSync(process.argv[1], "utf8").split("\n");
  let result = null;
  for (const line of lines) {
    const t = line.trim();
    if (!t) continue;
    let ev;
    try { ev = JSON.parse(t); } catch { continue; }
    if (ev && ev.type === "result" && typeof ev.result === "string") result = ev.result;
  }
  if (result === null) {
    process.stderr.write("trace judge: no result event found in stream\n");
    process.exit(4);
  }
  // Judges sometimes wrap the verdict in a ```json fence, which the pipeline
  // would reject as "not a JSON object". Strip it; the JSON inside is the verdict.
  result = result.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  process.stdout.write(JSON.stringify({ result }));
' "$STREAM_FILE"
