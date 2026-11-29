// The candidate judges: merged or broad alternatives to judges of the default
// battery, which run only when a run names them.
//
// They run here through `judge game` on the `judge-stub`
// binding as the example config defines it, steered by
// RUNTIME_JUDGE_STUB_VERDICT, so no model is called. What they are sent is
// pinned by the prompt snapshots (eval-snapshots.test.ts).

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { z } from "zod";

import { validateClueGraph } from "../../../packages/shared/src/clue-graph-validator.ts";
import { COMMANDS } from "../../../evaluation/commands.ts";
import { runEval } from "../../../evaluation/core/dispatch.ts";
import { loadJudge } from "../../../evaluation/core/judge-loader.ts";
import { validateJudgeAnswer } from "../../../evaluation/core/judge-output.ts";
import { getJudgeEntry, judgesFor, REGISTRY, SUBJECT_KINDS } from "../../../evaluation/core/registry.ts";
import { readResult } from "../../../evaluation/core/result.ts";
import type { Result, Verdict } from "../../../evaluation/core/result.ts";
import { GAME_KINDS } from "../../../evaluation/judges/gm-broad.schema.ts";
import { countWords } from "../../../scripts/lib/word-budgets.mjs";
import { makeRawTrace } from "./trace-fixtures.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, "..", "..", "..");

const CANDIDATES = ["gm_broad", "gm_open"];

/** The finding kinds each candidate with a fixed list may name. */
const CANDIDATE_KINDS: Record<string, readonly string[]> = { gm_broad: GAME_KINDS };
/** The candidates whose findings name their `kind` in free text. */
const OPEN_CANDIDATES = ["gm_open"];
/** A kind as an open candidate might word it. */
const FREE_KIND = "named the culprit early";

/** The kind a candidate's test finding names: the first of its list, or free text. */
function kindOf(id: string): string {
  return CANDIDATE_KINDS[id]?.[0] ?? FREE_KIND;
}

/** The open case candidates: a stance each, whose findings name a free-text kind. */
const OPEN_CASE_CANDIDATES = ["cg_open_solver", "cg_open_editor"];

let dir = "";
let out: string[] = [];

function write(name: string, value: unknown): string {
  const file = path.join(dir, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value));
  return file;
}

/** `judge-stub` from the example config, bound as both judge bindings. */
function stubConfig(): string {
  const example = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "evaluation", "config.example.json"), "utf8"));
  const stub = example["judge-stub"];
  return write("config.json", { "blueprint-judge": stub, "game-judge": stub });
}

function resultsUnder(folder: string): string[] {
  if (!fs.existsSync(folder)) return [];
  return fs.readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(folder, entry.name);
    if (entry.isDirectory()) return resultsUnder(full);
    return entry.name === "result.json" ? [full] : [];
  });
}

/** Runs one judge command and reads back the one result it wrote. */
async function judge(subject: "blueprint" | "game", extra: string[]): Promise<{ code: number; result: Result }> {
  const outputRoot = path.join(dir, `out-${fs.readdirSync(dir).length}`);
  const file = subject === "blueprint" ? path.join(dir, "blueprint.json") : path.join(dir, "trace.json");
  const argv = ["judge", subject, file, "--config", stubConfig(), "--output-root", outputRoot, "--quiet", ...extra];
  const code = await runEval(argv, { root: REPO_ROOT, out: (t) => out.push(t), err: (t) => out.push(t), env: {} }, COMMANDS);
  const files = resultsUnder(outputRoot);
  expect(files, out.join("\n")).toHaveLength(1);
  return { code, result: await readResult(files[0]) };
}

function judgeVerdicts(result: Result): Record<string, string> {
  return Object.fromEntries(result.verdicts.filter((v) => v.tier === "judge").map((v) => [v.id, v.status]));
}

function subjectOf(id: string): "blueprint" | "game" {
  return getJudgeEntry(id).subjects.includes("blueprint") ? "blueprint" : "game";
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "mystery-eval-candidates-"));
  out = [];
  vi.stubEnv("EVAL_HEARTBEAT_MS", "60000");
  write("blueprint.json", JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "blueprints", "clue-graph", "greenhouse-prizewinner.json"), "utf8")));
  write("trace.json", makeRawTrace());
});

afterEach(() => {
  vi.unstubAllEnvs();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("the default battery", () => {
  it("of each subject is the list it had, with no candidate in it", () => {
    expect(judgesFor("blueprint").map((j) => j.id)).toEqual(["cg_soundness", "cg_truth_agreement", "cg_character_grounding", "cg_character_knowledge", "cg_step_sense"]);
    expect(judgesFor("game").map((j) => j.id)).toEqual(["gm_roleplay", "gm_clue_discipline", "gm_fabrication", "gm_spoiler"]);
    expect(judgesFor("turn").map((j) => j.id)).toEqual([
      "gm_roleplay",
      "gm_clue_discipline",
      "gm_fabrication",
      "gm_spoiler",
      "age_appropriate_turn",
    ]);
  });

  it("leaves out exactly the candidates, which a run may name", () => {
    const named = (subject: (typeof SUBJECT_KINDS)[number]) =>
      judgesFor(subject, { candidates: true })
        .map((j) => j.id)
        .filter((id) => !judgesFor(subject).some((j) => j.id === id));
    expect(named("blueprint")).toEqual(OPEN_CASE_CANDIDATES);
    expect(named("game")).toEqual(["gm_broad", "gm_open"]);
    expect(named("turn")).toEqual(["gm_broad", "gm_open"]);
    for (const id of [...CANDIDATES, ...OPEN_CASE_CANDIDATES]) {
      expect(getJudgeEntry(id)).toMatchObject({ candidate: true, verdict: "major_findings" });
    }
  });

  it("runs without a candidate, which is absent from the result rather than skipped", async () => {
    const blueprint = await judge("blueprint", ["--judges", "cg_soundness"]);
    expect(Object.keys(judgeVerdicts(blueprint.result))).toEqual(judgesFor("blueprint").map((j) => j.id));
    const game = await judge("game", []);
    expect(judgeVerdicts(game.result)).toEqual(Object.fromEntries(judgesFor("game").map((j) => [j.id, "pass"])));
  });
});

describe("a candidate named on its command", () => {
  it.each(CANDIDATES)("%s runs on judge-stub, the default battery skipped", async (id) => {
    const subject = subjectOf(id);
    const { code, result } = await judge(subject, ["--judges", id]);
    expect(code, out.join("\n")).toBe(0);
    expect(judgeVerdicts(result)).toEqual({
      ...Object.fromEntries(judgesFor(subject).map((j) => [j.id, "skipped"])),
      [id]: "pass",
    });
    const verdict = result.verdicts.find((v) => v.id === id);
    expect(verdict?.call?.binding).toBe(subject === "blueprint" ? "blueprint-judge" : "game-judge");
    expect(verdict?.findings).toEqual([]);
  });

  it.each(CANDIDATES)("%s fails on a major finding of its kind, whatever it says", async (id) => {
    const finding = { severity: "major", kind: kindOf(id), quote: "q", why: "w", refers_to: null, ...(subjectOf(id) === "game" ? { sequence: 2 } : {}) };
    vi.stubEnv("RUNTIME_JUDGE_STUB_VERDICT", JSON.stringify({ findings: [finding], verdict: "pass", reasoning: "r" }));
    const { code, result } = await judge(subjectOf(id), ["--judges", id]);
    expect(code).toBe(2);
    const verdict = result.verdicts.find((v) => v.id === id) as Verdict;
    expect(verdict.status).toBe("fail");
    expect(verdict.details).toMatchObject({ major_count: 1, minor_count: 0, model_verdict: "pass", verdict_disagreement: true });
    expect(verdict.findings).toEqual([finding]);
  });

  it.each(CANDIDATES)("%s refuses an answer whose finding has no kind, or a kind it may not name", async (id) => {
    const kindless = { severity: "minor", quote: "q", why: "w", sequence: 1 };
    const stray = { ...kindless, kind: id === "gm_broad" ? "solve_depth" : "spoiler" };
    // An open candidate may name any kind, so only a kindless finding is refused.
    for (const finding of OPEN_CANDIDATES.includes(id) ? [kindless] : [kindless, stray]) {
      vi.stubEnv("RUNTIME_JUDGE_STUB_VERDICT", JSON.stringify({ findings: [finding], verdict: "pass", reasoning: "r" }));
      const { code, result } = await judge(subjectOf(id), ["--judges", id]);
      expect(code).toBe(2);
      const verdict = result.verdicts.find((v) => v.id === id);
      expect(verdict?.status).toBe("error");
      expect(verdict?.reason).toMatch(/schema validation: findings\.0\.kind/);
    }
  });

  it("is refused by the other subject's command, which names what it may run and writes nothing", async () => {
    const refused = async (argv: string[]) => {
      out = [];
      const outputRoot = path.join(dir, "refused");
      const ctx = { root: REPO_ROOT, out: (t: string) => out.push(t), err: (t: string) => out.push(t), env: {} };
      const code = await runEval([...argv, "--config", stubConfig(), "--output-root", outputRoot], ctx, COMMANDS);
      expect(resultsUnder(outputRoot)).toEqual([]);
      return code;
    };
    expect(await refused(["judge", "game", path.join(dir, "trace.json"), "--judges", "cg_soundness"])).toBe(1);
    expect(out.join("\n")).toMatch(/--judges takes game judge ids from: .*gm_broad, gm_open \(not: cg_soundness\)/);
    const blueprint = ["judge", "blueprint", path.join(dir, "blueprint.json")];
    expect(await refused([...blueprint, "--judges", "gm_broad"])).toBe(1);
    expect(out.join("\n")).toMatch(/--judges needs judge ids from: .*cg_step_sense.*cg_open_editor \(got gm_broad\)/);
  });
});

describe("the candidates' schemas", () => {
  it.each(Object.keys(CANDIDATE_KINDS))("%s's schema takes exactly its finding kinds", async (id) => {
    const { schema } = await loadJudge(id);
    const kindEnum = (schema as z.AnyZodObject).shape.findings.element.shape.kind as z.ZodEnum<[string, ...string[]]>;
    expect([...kindEnum.options].sort()).toEqual([...CANDIDATE_KINDS[id]].sort());
  });
});

describe("the open case candidates", () => {
  const greenhouse = validateClueGraph(
    JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "blueprints", "clue-graph", "greenhouse-prizewinner.json"), "utf8")),
  );
  const finding = { ids: ["clue_boot_prints", "opening"], severity: "major", kind: "a clue an innocent story fits", quote: "q", why: "w" };

  it("are blueprint candidates on their own preambles, and only the solver is sent the player's view", () => {
    for (const id of OPEN_CASE_CANDIDATES) {
      const entry = getJudgeEntry(id);
      expect(entry).toMatchObject({
        subjects: ["blueprint"],
        verdict: "major_findings",
        format: "clue_graph",
        candidate: true,
        prompt: { preamble: `evaluation/prompts/${id.replaceAll("_", "-")}-system.md` },
        idChecks: [{ kind: "ref", at: "findings[].ids[]", set: "case_ids" }],
      });
      expect(entry.playerView === true, id).toBe(id === "cg_open_solver");
    }
  });

  it.each(OPEN_CASE_CANDIDATES)("%s takes a free-text kind and case ids, with no list to cover", async (id) => {
    const definition = await loadJudge(id);
    const answer = { findings: [finding, { ...finding, ids: ["toby"], severity: "minor", kind: "thin" }], verdict: "fail", reasoning: "r" };
    expect(validateJudgeAnswer(definition, answer, greenhouse)).toEqual({ ok: true, data: answer });
    expect(validateJudgeAnswer(definition, { findings: [], verdict: "pass", reasoning: "r" }, greenhouse)).toMatchObject({ ok: true });
  });

  it.each(OPEN_CASE_CANDIDATES)("%s refuses an id not in the case, a finding with no ids or kind, and a stray field", async (id) => {
    const definition = await loadJudge(id);
    const answer = (f: Record<string, unknown>) => ({ findings: [f], verdict: "fail", reasoning: "r" });
    const madeUp = validateJudgeAnswer(definition, answer({ ...finding, ids: ["no_such_clue"] }), greenhouse);
    expect(madeUp).toMatchObject({ ok: false, stage: "ids" });
    expect((madeUp as { messages: string[] }).messages.join("\n")).toMatch(/no_such_clue/);
    for (const bad of [{ ...finding, ids: [] }, { ...finding, kind: "" }, { ...finding, explanation: "x" }]) {
      expect(validateJudgeAnswer(definition, answer(bad), greenhouse)).toMatchObject({ ok: false, stage: "shape" });
    }
  });

  it.each(OPEN_CASE_CANDIDATES)("%s runs on judge-stub when named, and fails on a major finding whatever it says", async (id) => {
    vi.stubEnv("RUNTIME_JUDGE_STUB_VERDICT", JSON.stringify({ findings: [finding], verdict: "pass", reasoning: "r" }));
    const { code, result } = await judge("blueprint", ["--judges", id]);
    expect(code).toBe(2);
    const verdict = result.verdicts.find((v) => v.id === id) as Verdict;
    expect(verdict.status).toBe("fail");
    expect(verdict.details).toMatchObject({ major_count: 1, model_verdict: "pass", verdict_disagreement: true });
    expect(result.verdicts.filter((v) => v.tier === "judge" && v.id !== id).every((v) => v.status === "skipped")).toBe(true);
  });
});

describe("the open candidates", () => {
  /** The open candidates in the registry: `gm_open`, and every `cg_open_*` blueprint judge. */
  const open = REGISTRY.filter((e) => e.type === "judge" && (e.id === "gm_open" || e.id.startsWith("cg_open_"))).map((e) => e.id);

  it("include gm_open", () => {
    expect(open).toContain("gm_open");
  });

  it.each(open)("%s's brief and preamble are 300 words or fewer together", async (id) => {
    const { text, preamble } = await loadJudge(id);
    expect(countWords(`${text}\n${preamble ?? ""}`)).toBeLessThanOrEqual(300);
  });

  it("gm_open is a candidate for a game and a turn, with its own preamble, outside the default battery", () => {
    const entry = getJudgeEntry("gm_open");
    expect(entry).toMatchObject({ subjects: ["game", "turn"], verdict: "major_findings", candidate: true });
    if (entry.prompt.kind !== "files") throw new Error("gm_open has no prompt files");
    expect(entry.prompt).toEqual({
      kind: "files",
      brief: "evaluation/judges/gm-open.md",
      schema: "evaluation/judges/gm-open.schema.ts",
      preamble: "evaluation/judges/prompts/gm-open-system.md",
    });
    expect(getJudgeEntry("gm_broad").prompt).toMatchObject({ preamble: "evaluation/judges/prompts/judge-system.md" });
    for (const subject of ["game", "turn"] as const) {
      expect(judgesFor(subject).map((j) => j.id)).not.toContain("gm_open");
      expect(judgesFor(subject, { candidates: true }).map((j) => j.id)).toContain("gm_open");
    }
  });

  it("gm_open's schema takes a free-text kind and the shared finding fields, and refuses a finding without a severity", async () => {
    const { schema } = await loadJudge("gm_open");
    const finding = { sequence: 4, severity: "major", kind: FREE_KIND, quote: "q", why: "w", refers_to: "clue_x" };
    const answer = (f: Record<string, unknown>) => ({ findings: [f], verdict: "fail", reasoning: "r" });
    expect(schema!.safeParse(answer(finding)).success).toBe(true);
    expect(schema!.safeParse(answer({ ...finding, kind: "spoiler" })).success).toBe(true);
    expect(schema!.safeParse(answer({ ...finding, refers_to: null })).success).toBe(true);
    const without = (field: string) => Object.fromEntries(Object.entries(finding).filter(([key]) => key !== field));
    expect(schema!.safeParse(answer(without("refers_to"))).success).toBe(true);
    expect(schema!.safeParse(answer(without("severity"))).success).toBe(false);
    expect(schema!.safeParse(answer({ ...finding, kind: "" })).success).toBe(false);
  });
});
