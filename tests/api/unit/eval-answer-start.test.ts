// When a model call has begun answering, so its prompt is in the CLI's cache:
// the first streamed event after the CLI's own start event. Read by the
// runner's `onAnswering`, which lets a warm-first gate release the calls
// waiting on the first one before it finishes.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { showsAnswering, streamShowsAnswering } from "../../../evaluation/core/answer-start.ts";
import type { ResolvedBinding } from "../../../evaluation/core/config.ts";
import { runModel } from "../../../evaluation/core/runner.ts";
import { WarmFirst } from "../../../evaluation/core/warm-first.ts";

const INIT = JSON.stringify({ type: "system", subtype: "init", session_id: "s" });
const THINKING = JSON.stringify({ type: "system", subtype: "thinking_tokens", tokens: 12 });

// Streams the CLI's start event, then after STREAM_WRAPPER_FIRST_MS an event
// showing the model answering (unless STREAM_WRAPPER_INIT_ONLY is set), then
// answers after STREAM_WRAPPER_END_MS.
const WRAPPER = `#!/usr/bin/env node
const fs = require("node:fs");
const stream = process.env.EVAL_STREAM_FILE;
fs.writeFileSync(stream, ${JSON.stringify(INIT)} + "\\n");
setTimeout(() => {
  if (!process.env.STREAM_WRAPPER_INIT_ONLY) fs.appendFileSync(stream, ${JSON.stringify(THINKING)} + "\\n");
}, Number(process.env.STREAM_WRAPPER_FIRST_MS));
setTimeout(() => process.stdout.write(JSON.stringify({ result: "ok" })), Number(process.env.STREAM_WRAPPER_END_MS));
`;

let dir: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "eval-answer-start-"));
  fs.writeFileSync(path.join(dir, "wrapper.cjs"), WRAPPER, { mode: 0o755 });
});

afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

function binding(): ResolvedBinding {
  return {
    name: "streaming",
    cmd: path.join(dir, "wrapper.cjs"),
    command: path.join(dir, "wrapper.cjs"),
    args: ["{{system_prompt_file}}", "{{user_message_file}}"],
    extract_path: "result",
    model: null,
    timeout_ms: 10_000,
    retries: 0,
  };
}

function call(step: string, env: Record<string, string>, onAnswering?: () => void) {
  return runModel({ binding: binding(), step, systemPrompt: "S", userMessage: "U", logDir: dir, env, onAnswering });
}

describe("showsAnswering", () => {
  it("is false for the CLI's start event, another CLI's events, and a line that is not a JSON object", () => {
    expect(showsAnswering(INIT)).toBe(false);
    expect(showsAnswering(JSON.stringify({ type: "system", subtype: "status" }))).toBe(false);
    // Codex streams these before its model has read the prompt.
    expect(showsAnswering(JSON.stringify({ type: "thread.started", thread_id: "t" }))).toBe(false);
    expect(showsAnswering(JSON.stringify({ type: "turn.started" }))).toBe(false);
    expect(showsAnswering("not json")).toBe(false);
    expect(showsAnswering("3")).toBe(false);
  });

  it("is true for the Claude CLI's events that come once the model is answering", () => {
    expect(showsAnswering(THINKING)).toBe(true);
    expect(showsAnswering(JSON.stringify({ type: "assistant", message: {} }))).toBe(true);
    expect(showsAnswering(JSON.stringify({ type: "stream_event", event: {} }))).toBe(true);
    expect(showsAnswering(JSON.stringify({ type: "result", subtype: "success" }))).toBe(true);
  });

  it("reads only complete lines of a stream", () => {
    expect(streamShowsAnswering(`${INIT}\n`)).toBe(false);
    expect(streamShowsAnswering(`${INIT}\n${THINKING}`)).toBe(false);
    expect(streamShowsAnswering(`${INIT}\n${THINKING}\n`)).toBe(true);
    expect(streamShowsAnswering("")).toBe(false);
  });
});

describe("the runner's onAnswering", () => {
  it("is called once, when the stream shows the model answering, before the call ends", async () => {
    const seen: number[] = [];
    const started = Date.now();
    const outcome = await call("answers", { STREAM_WRAPPER_FIRST_MS: "100", STREAM_WRAPPER_END_MS: "1500" }, () => seen.push(Date.now() - started));
    const ended = Date.now() - started;
    expect(outcome.ok).toBe(true);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toBeLessThan(ended - 500);
  });

  it("is never called when the stream holds only the CLI's start", async () => {
    const seen: number[] = [];
    const outcome = await call("silent", { STREAM_WRAPPER_INIT_ONLY: "1", STREAM_WRAPPER_FIRST_MS: "50", STREAM_WRAPPER_END_MS: "500" }, () => seen.push(1));
    expect(outcome.ok).toBe(true);
    expect(seen).toEqual([]);
  });
});

describe("warm-first on a streaming wrapper", () => {
  it("starts the calls waiting on the first as soon as it is answering, not when it ends", async () => {
    const warm = new WarmFirst();
    const env = { STREAM_WRAPPER_FIRST_MS: "100", STREAM_WRAPPER_END_MS: "2000" };
    const spans = new Map<string, { start: number; end: number }>();
    const timed = (label: string) =>
      warm.run(label, "same", async (warmed) => {
        const start = Date.now();
        const outcome = await call(label, env, warmed);
        spans.set(label, { start, end: Date.now() });
        return outcome;
      });
    const results = await Promise.all([timed("first"), timed("second")]);
    expect(results.every((outcome) => outcome.ok)).toBe(true);
    const first = spans.get("first")!;
    const second = spans.get("second")!;
    expect(second.start).toBeGreaterThan(first.start);
    expect(second.start).toBeLessThan(first.end);
  });
});
