// Warm-first in `judge turn`: the run's first judge call with a system prompt
// finishes before any other call with it starts, so that one fills the model
// CLI's cache for the rest. Judged through `judgeTurn` on a stub wrapper that
// records when each call started and ended, and with which system prompt.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { CallMemo, FinishedCall } from "../../../evaluation/core/runner.ts";
import { judgeTurn } from "../../../evaluation/runtime/lib/judges.ts";
import { WarmFirst } from "../../../evaluation/runtime/lib/warm-first.ts";
import { judgeStubBinding, makeTurn } from "./runtime-turn-helpers.ts";

interface Span {
  system: string;
  step: string;
  start: number;
  end: number;
}

// Sleeps long enough that calls started together overlap, whatever each
// process's start-up skew; fails the very first
// call of the test when WARM_STUB_FAIL_FIRST names a marker file not yet made.
const WRAPPER = `#!/usr/bin/env node
const fs = require("node:fs");
const crypto = require("node:crypto");
const path = require("node:path");
const [systemFile, userFile] = process.argv.slice(2);
const system = crypto.createHash("sha256").update(fs.readFileSync(systemFile)).digest("hex");
JSON.parse(fs.readFileSync(userFile, "utf8"));
const start = Date.now();
setTimeout(() => {
  const marker = process.env.WARM_STUB_FAIL_FIRST;
  const fail = marker !== undefined && !fs.existsSync(marker);
  if (fail) fs.writeFileSync(marker, "");
  fs.appendFileSync(process.env.WARM_STUB_LOG, JSON.stringify({ system, step: path.basename(systemFile), start, end: Date.now() }) + "\\n");
  if (fail) process.exit(1);
  process.stdout.write(JSON.stringify({ estimated_reading_age: 8, findings: [], verdict: "pass", reasoning: "Stub." }));
}, 400);
`;

let dir: string;
let spansFile: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "mystery-warm-first-"));
  spansFile = path.join(dir, "spans.jsonl");
  fs.writeFileSync(path.join(dir, "wrapper.cjs"), WRAPPER, { mode: 0o755 });
  process.env.WARM_STUB_LOG = spansFile;
});

afterEach(() => {
  delete process.env.WARM_STUB_LOG;
  delete process.env.WARM_STUB_FAIL_FIRST;
});

function binding() {
  return judgeStubBinding({ command: path.join(dir, "wrapper.cjs"), args: ["{{system_prompt_file}}", "{{user_message_file}}"] });
}

/** Three turns on one case, each judged by `ids`, all at once, through one gate. */
function judgeAtOnce(ids: string[], warm: WarmFirst, memo?: CallMemo) {
  return Promise.all(
    ["Then why are your hands shaking?", "Where were you at nine?", "Who has the key?"].map((question, index) =>
      judgeTurn(ids, makeTurn({ action: { type: "ask", player_input: question } }), {
        root: process.cwd(),
        binding: binding(),
        logDir: path.join(dir, `turn-${index}`),
        warm,
        memo,
      }),
    ),
  );
}

function spans(): Span[] {
  return fs.readFileSync(spansFile, "utf8").trim().split("\n").map((line) => JSON.parse(line) as Span);
}

function bySystem(all: Span[]): Map<string, Span[]> {
  const groups = new Map<string, Span[]>();
  for (const span of all) groups.set(span.system, [...(groups.get(span.system) ?? []), span]);
  return groups;
}

describe("warm-first", () => {
  it("ends the first call with a system prompt before any other call with it starts", async () => {
    const results = await judgeAtOnce(["gm_spoiler", "gm_roleplay"], new WarmFirst());
    expect(results.flat().map((verdict) => verdict.status)).toEqual(Array(6).fill("pass"));
    const groups = bySystem(spans());
    expect(groups.size).toBe(2);
    for (const group of groups.values()) {
      expect(group).toHaveLength(3);
      const [first, ...rest] = [...group].sort((a, b) => a.start - b.start);
      for (const later of rest) expect(later.start).toBeGreaterThanOrEqual(first.end);
    }
  });

  it("holds no call behind another system prompt's first call", async () => {
    await judgeAtOnce(["gm_spoiler", "gm_roleplay"], new WarmFirst());
    const [spoiler, roleplay] = [...bySystem(spans()).values()].map((group) => [...group].sort((a, b) => a.start - b.start)[0]);
    // The two judges' first calls run at the same time.
    expect(spoiler.start).toBeLessThan(roleplay.end);
    expect(roleplay.start).toBeLessThan(spoiler.end);
  });

  it("holds every model judge, the age judge too, each behind its own first call", async () => {
    await judgeAtOnce(["age_appropriate_turn"], new WarmFirst());
    const [group] = [...bySystem(spans()).values()];
    const [first, ...rest] = [...group].sort((a, b) => a.start - b.start);
    expect(rest).toHaveLength(2);
    for (const later of rest) expect(later.start).toBeGreaterThanOrEqual(first.end);
  });

  it("lets the waiting calls run once a failed first call ends, and says so once", async () => {
    process.env.WARM_STUB_FAIL_FIRST = path.join(dir, "failed");
    const lines: string[] = [];
    const results = await judgeAtOnce(["gm_spoiler"], new WarmFirst((line) => lines.push(line)));
    expect(results.flat().map((verdict) => verdict.status).sort()).toEqual(["error", "pass", "pass"]);
    const [first, ...rest] = spans().sort((a, b) => a.start - b.start);
    for (const later of rest) expect(later.start).toBeGreaterThanOrEqual(first.end);
    expect(lines).toEqual([
      "gm_spoiler: waiting for the first call with its system prompt to fill the cache",
      "gm_spoiler: the first call with its system prompt failed; the calls waiting on it start cold",
    ]);
  });

  it("answers a call the memo holds at once, neither waiting nor holding others", async () => {
    const questions = ["Then why are your hands shaking?", "Where were you at nine?", "Who has the key?"];
    const judging = (index: number, warm: WarmFirst, memo: CallMemo) => ({
      root: process.cwd(),
      binding: binding(),
      logDir: path.join(dir, `memo-${warm === shared ? "again" : "first"}-${index}`),
      warm,
      memo,
    });
    const turn = (index: number) => makeTurn({ action: { type: "ask", player_input: questions[index] } });
    // A first run keeps each turn's call by its prompt hash.
    const kept: Array<[string, FinishedCall]> = [];
    const keeping: CallMemo = { recall: () => null, keep: (hash, finished) => kept.push([hash, finished]) };
    let shared: WarmFirst | null = null;
    for (const index of [0, 1, 2]) await judgeTurn(["gm_spoiler"], turn(index), judging(index, new WarmFirst(), keeping));
    fs.rmSync(spansFile);

    // Again, through one gate, remembering all but the first turn's call, which starts first.
    const remembered = new Map(kept.slice(1));
    const memo: CallMemo = { recall: (hash) => remembered.get(hash) ?? null, keep: () => {} };
    shared = new WarmFirst();
    const started = Date.now();
    const settled = new Map<number, number>();
    const run = (index: number) =>
      judgeTurn(["gm_spoiler"], turn(index), judging(index, shared as WarmFirst, memo)).then(([verdict]) => {
        settled.set(index, Date.now() - started);
        return verdict;
      });
    const uncached = run(0);
    await new Promise((resolve) => setTimeout(resolve, 100));
    const results = await Promise.all([uncached, run(1), run(2)]);

    expect(results.map((verdict) => verdict.status)).toEqual(["pass", "pass", "pass"]);
    const [only] = spans();
    expect(spans()).toHaveLength(1);
    // The remembered calls settled while the first was still in its wrapper.
    expect(settled.get(1)).toBeLessThan(only.end - started);
    expect(settled.get(2)).toBeLessThan(only.end - started);

    // A call the memo answers first takes no turn as the warming call: the next two still go one after the other.
    fs.rmSync(spansFile);
    remembered.clear();
    remembered.set(...kept[0]);
    const warm = new WarmFirst();
    await judgeTurn(["gm_spoiler"], turn(0), { ...judging(0, warm, memo), logDir: path.join(dir, "memo-hit-first-0") });
    await Promise.all([1, 2].map((index) => judgeTurn(["gm_spoiler"], turn(index), { ...judging(index, warm, memo), logDir: path.join(dir, `memo-hit-first-${index}`) })));
    const [earlier, later] = spans().sort((a, b) => a.start - b.start);
    expect(spans()).toHaveLength(2);
    expect(later.start).toBeGreaterThanOrEqual(earlier.end);
  });
});

describe("WarmFirst", () => {
  it("keys calls by their system prompt alone", async () => {
    const warm = new WarmFirst();
    const order: string[] = [];
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const first = warm.run("a", "same", async () => {
      order.push("first start");
      await gate;
      order.push("first end");
      return { ok: true };
    });
    const second = warm.run("a", "same", async () => {
      order.push("second start");
      return { ok: true };
    });
    const other = warm.run("b", "other", async () => {
      order.push("other start");
      return { ok: true };
    });
    await other;
    release();
    await Promise.all([first, second]);
    expect(order).toEqual(["first start", "other start", "first end", "second start"]);
  });
});
