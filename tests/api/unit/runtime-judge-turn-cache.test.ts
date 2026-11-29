// `judge turn` end to end over a greenhouse case file, on the stub narrator and
// the judge stub, read back from what the run leaves in its call log: each
// game-master judge is sent the case at the end of its system prompt and the
// subject alone in its user message, and a run's first call with a system
// prompt ends before any other call with it starts. The composers and the gate
// are unit-tested beside their code (`clue-graph-evaluation.test.ts`,
// `runtime-warm-first.test.ts`); this checks that the command wires them up.

import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { runEval } from "../../../evaluation/core/dispatch.ts";
import { readResult } from "../../../evaluation/core/result.ts";
import { judgedCase } from "../../../evaluation/judges/index.ts";
import { judgeTurnCommand } from "../../../evaluation/runtime/judge-turn.ts";
import { loadCasesFrom, readBlueprint } from "../../../evaluation/runtime/lib/case.ts";
import { CASE_HEADING } from "../../../evaluation/runtime/lib/judges.ts";

const ROOT = process.cwd();
const CASES = "evaluation/runtime/cases/clue-graph/greenhouse/whole-fact.ts";
const GREENHOUSE_FILE = "blueprints/clue-graph/greenhouse-prizewinner.json";
const JUDGES = ["gm_clue_discipline", "gm_spoiler", "age_appropriate_turn"];
const SAMPLES = 2;

interface Call {
  subject: string;
  judge: string;
  status: string;
  system: string;
  user: string;
  hash: string;
  /** When its prompt files were written, just before its wrapper started (after any wait). */
  start: number;
  /** When its last attempt's wrapper exited. */
  end: number;
}

let scratch = "";
let code = -1;
const calls: Call[] = [];

beforeAll(async () => {
  scratch = fs.mkdtempSync(path.join(os.tmpdir(), "mystery-judge-turn-cache-"));
  const config = path.join(scratch, "config.json");
  const stub = (cmd: string) => ({ cmd, args: ["{{user_message_file}}"], timeout_ms: 30_000 });
  fs.writeFileSync(config, JSON.stringify({
    "narrator-stub": stub("evaluation/runtime/config/wrappers/stub-runtime.sh"),
    "judge-stub": stub("evaluation/runtime/config/wrappers/stub-judge.sh"),
  }));
  const outputRoot = path.join(scratch, "out");
  code = await runEval(
    ["judge", "turn", CASES, "--narrator", "narrator-stub", "--judges", JUDGES.join(","), "--judge-binding", "judge-stub",
      "--samples", String(SAMPLES), "--concurrency", "4", "--config", config, "--output-root", outputRoot],
    { root: ROOT, out: () => {}, err: () => {}, env: {} },
    [judgeTurnCommand],
  );
  const [day] = fs.readdirSync(outputRoot);
  const [run] = fs.readdirSync(path.join(outputRoot, day));
  const runDir = path.join(outputRoot, day, run);
  for (const entry of fs.readdirSync(runDir, { withFileTypes: true }).filter((item) => item.isDirectory())) {
    const logs = path.join(runDir, entry.name, "logs");
    const result = await readResult(path.join(runDir, entry.name, "result.json"));
    for (const verdict of result.verdicts.filter((item) => item.call?.binding === "judge-stub")) {
      const step = `judge-${verdict.id}`;
      const system = fs.readFileSync(path.join(logs, `${step}.system.txt`), "utf8");
      const invocations = fs.readdirSync(logs).filter((file) => file.startsWith(`${step}.attempt-`) && file.endsWith(".invocation.json"));
      calls.push({
        subject: entry.name,
        judge: verdict.id,
        status: verdict.status,
        system,
        user: fs.readFileSync(path.join(logs, `${step}.user.txt`), "utf8"),
        hash: createHash("sha256").update(system).digest("hex"),
        start: fs.statSync(path.join(logs, `${step}.system.txt`)).mtimeMs,
        end: Math.max(...invocations.map((file) => fs.statSync(path.join(logs, file)).mtimeMs)),
      });
    }
  }
});

afterAll(() => fs.rmSync(scratch, { recursive: true, force: true }));

describe("judge turn over a greenhouse case file, from its call log", () => {
  it("made every judge call, each case's samples by each judge, and each passed", async () => {
    // 2, not 1: the run finished, and only the cases' graded `expect` failed, on the stub's content-free narration.
    expect(code).toBe(2);
    expect(calls.map((call) => call.status)).toEqual(Array(calls.length).fill("pass"));
    const subjects = new Set(calls.map((call) => call.subject));
    expect(subjects.size).toBe((await loadCasesFrom(path.resolve(ROOT, CASES))).length * SAMPLES);
    for (const judge of JUDGES) expect(calls.filter((call) => call.judge === judge)).toHaveLength(subjects.size);
  });

  it("sends each gm_* judge the case at the end of its system prompt, and its user message only the id, context and subject", async () => {
    const { blueprint } = await readBlueprint(GREENHOUSE_FILE, ROOT);
    const caseJson = JSON.stringify(judgedCase(blueprint));
    const section = `\n\n---\n\n${CASE_HEADING}\n\n\`blueprint\`, the case:\n\n\`\`\`json\n${caseJson}\n\`\`\`\n`;
    const gm = calls.filter((call) => call.judge.startsWith("gm_"));
    expect(gm.length).toBeGreaterThan(0);
    for (const call of gm) {
      expect(call.system.endsWith(section), `${call.subject} ${call.judge}`).toBe(true);
      const message = JSON.parse(call.user);
      expect(Object.keys(message)).toEqual(["dimension_id", "context", "subject"]);
      expect(message.dimension_id).toBe(call.judge);
      expect(call.user).not.toContain("\"blueprint\"");
      expect(call.user).not.toContain(caseJson);
    }
  });

  it("gives all calls of one judge one system prompt, and each judge its own", () => {
    for (const judge of JUDGES) expect(new Set(calls.filter((call) => call.judge === judge).map((call) => call.hash)).size, judge).toBe(1);
    expect(new Set(calls.map((call) => call.hash)).size).toBe(JUDGES.length);
  });

  it("ends the first call with each system prompt before any other call with it starts", () => {
    for (const judge of JUDGES) {
      const [first, ...rest] = calls.filter((call) => call.judge === judge).sort((a, b) => a.start - b.start);
      expect(rest.length).toBeGreaterThan(0);
      for (const later of rest) expect(later.start, `${judge}: ${later.subject} after ${first.subject}`).toBeGreaterThanOrEqual(first.end);
    }
  });
});
