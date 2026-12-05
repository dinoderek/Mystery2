// `judge game` and the narration break runner hold a game's later judges until
// its first has filled the prompt cache, then start them together; and a
// finished run prints what it read from the cache. Run on a stub wrapper that
// streams as the Claude CLI does: its start, then, a little later, an event
// that shows the model answering, and its usage in the final result event.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { COMMANDS } from "../../../evaluation/commands.ts";
import type { ResolvedBinding } from "../../../evaluation/core/config.ts";
import { runEval } from "../../../evaluation/core/dispatch.ts";
import { createRunFolder } from "../../../evaluation/core/run-folder.ts";
import { WarmFirst } from "../../../evaluation/core/warm-first.ts";
import { runGameBreak } from "../../../evaluation/judges/breaks-run.ts";

const GAME = path.join(process.cwd(), "evaluation/judges/breaks/games/missing-blue-rosette-57613af7.json");
const ANSWERING_MS = 300;
const ENDS_MS = 3000;

// Records each call's judge, start and end; the judge is the one its user
// message ends by naming (`core/judge-prompt-shared.ts`).
const WRAPPER = `#!/usr/bin/env node
const fs = require("node:fs");
const [, userFile] = process.argv.slice(2);
const judge = /Judge \`([a-z_]+)\`/.exec(fs.readFileSync(userFile, "utf8"))[1];
const stream = process.env.EVAL_STREAM_FILE;
const start = Date.now();
fs.writeFileSync(stream, JSON.stringify({ type: "system", subtype: "init" }) + "\\n");
setTimeout(() => fs.appendFileSync(stream, JSON.stringify({ type: "system", subtype: "thinking_tokens" }) + "\\n"), ${ANSWERING_MS});
setTimeout(() => {
  const usage = { input_tokens: 2, output_tokens: 10, cache_read_input_tokens: 300, cache_creation_input_tokens: 100 };
  fs.appendFileSync(stream, JSON.stringify({ type: "result", total_cost_usd: 0.01, usage }) + "\\n");
  fs.appendFileSync(process.env.SPANS_FILE, JSON.stringify({ judge, start, end: Date.now() }) + "\\n");
  process.stdout.write(JSON.stringify({ result: JSON.stringify({ findings: [], verdict: "pass", reasoning: "Stub." }) }));
}, ${ENDS_MS});
`;

interface Span {
  judge: string;
  start: number;
  end: number;
}

let dir: string;
let spansFile: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "judge-game-warm-"));
  spansFile = path.join(dir, "spans.jsonl");
  fs.writeFileSync(path.join(dir, "wrapper.cjs"), WRAPPER, { mode: 0o755 });
  process.env.SPANS_FILE = spansFile;
});

afterEach(() => {
  delete process.env.SPANS_FILE;
  fs.rmSync(dir, { recursive: true, force: true });
});

function spans(): Span[] {
  return fs.readFileSync(spansFile, "utf8").trim().split("\n").map((line) => JSON.parse(line) as Span).sort((a, b) => a.start - b.start);
}

/** The first call went alone, and the rest started once it was answering, together, before it ended. */
function expectWarmFirst(all: Span[], count: number) {
  expect(all).toHaveLength(count);
  const [first, ...rest] = all;
  for (const later of rest) {
    expect(later.start - first.start).toBeGreaterThanOrEqual(ANSWERING_MS);
    expect(later.start).toBeLessThan(first.end);
  }
}

describe("warm-first in the game judges", () => {
  it("judge game starts four judges once the first is answering, and prints the cache it read", async () => {
    const binding = { cmd: path.join(dir, "wrapper.cjs"), args: ["{{system_prompt_file}}", "{{user_message_file}}"], extract_path: "result", model: "stub", timeout_ms: 20_000, retries: 0 };
    const config = path.join(dir, "config.json");
    fs.writeFileSync(config, JSON.stringify({ "game-judge": binding }));
    const out: string[] = [];
    const code = await runEval(
      ["judge", "game", GAME, "--config", config, "--output-root", path.join(dir, "out"), "--quiet"],
      { root: process.cwd(), env: {}, out: (line) => out.push(line), err: (line) => out.push(line) },
      COMMANDS,
    );
    expect(code, out.join("\n")).toBe(0);
    expectWarmFirst(spans(), 5);
    expect(out).toContain("[eval] cache, judge: 5 call(s), 1,500 read, 500 written, 2,010 input in all; 75% of input read from cache");
  });

  it("a break run holds a game's later judges, and its later samples, behind the first", async () => {
    const binding: ResolvedBinding = {
      name: "game-judge",
      cmd: path.join(dir, "wrapper.cjs"),
      command: path.join(dir, "wrapper.cjs"),
      args: ["{{system_prompt_file}}", "{{user_message_file}}"],
      extract_path: "result",
      model: "stub",
      timeout_ms: 20_000,
      retries: 0,
    };
    const run = createRunFolder({ outputRoot: path.join(dir, "out"), command: "judge breaks", argv: [], root: process.cwd(), bindings: [binding], commit: { commit: null, tree_clean: null } });
    const trace = JSON.parse(fs.readFileSync(GAME, "utf8"));
    const warm = new WarmFirst();
    const judge = (id: string, selection: string[]) => runGameBreak({ id, trace, selection, run, binding, warm, expect: (verdict) => verdict });
    const results = await Promise.all([judge("clean#1", ["gm_spoiler", "gm_roleplay", "gm_refusal"]), judge("clean#2", ["gm_spoiler"])]);
    expect(results.flatMap((result) => result.verdicts.map((verdict) => verdict.status))).toEqual(["pass", "pass", "pass", "pass"]);
    expectWarmFirst(spans(), 4);
  });
});
