import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { selectedJudgeIds } from "../../../evaluation/blueprint/commands.ts";
import { judgeVersions } from "../../../evaluation/core/judge-version.ts";
import { readResult, RESULT_SCHEMA_VERSION, summarize } from "../../../evaluation/core/result.ts";
import type { Verdict } from "../../../evaluation/core/result.ts";
import { contentHash } from "../../../evaluation/core/suite-attributes.ts";
import { projectHiddenTruth } from "../../../packages/blueprint-generator/src/hidden-truth.ts";
import { timelineFact } from "../../../packages/shared/src/clue-graph-schema.ts";
import { main } from "../../../scripts/dev-cli.mjs";
import { floors, sizedCase } from "./fixtures/clue-graph-sized.ts";

const blueprint = sizedCase(floors("small"), "small");
const hiddenTruth = projectHiddenTruth(blueprint);
const coreTruth = { ...hiddenTruth, truth: { ...hiddenTruth.truth, timeline: hiddenTruth.truth.timeline.slice(0, 1) } };
const brief = { brief: "A missing cake at the village fete.", size: "small", difficulty: "easy", coreTruth, hiddenTruth };
const characters = {
  characters: [{ id: "culprit", personality: "Cheerful.", want: "Enjoy tea.", fear: "Being blamed.",
    truthful_account: ["At the fete."], secret_or_misunderstanding: "None.", lie_and_retraction: [] }],
  notes: [],
  trace_ledger: [{ event_ref: timelineFact(hiddenTruth.truth.timeline[0]), observation: "A trace.", source: "A witness.",
    proves: "Someone was there.", does_not_prove: "Who was there.", alternative_explanations: [] }],
};
const routes = {
  routes: [1, 2].map((n) => ({
    id: `route-${n}`, approach: "Gather evidence.", independent_of_confession: true,
    steps: [{ action: "Look for cake.", discovery: "Crumbs.", inference: "Someone ate it." }],
  })),
  innocent_clearings: [], red_herrings: [], risks: [],
};
const major = { severity: "major", kind: "does_not_follow", ids: ["culprit_named"], explanation: "The culprit rule needs a better explanation." };
const verdicts: Verdict[] = [
  { id: "clue_graph_valid", tier: "mechanical", status: "pass" },
  ...selectedJudgeIds("all").map((id): Verdict => id === "cg_soundness"
    ? { id, tier: "judge", status: "fail", findings: [major] }
    : { id, tier: "judge", status: "pass" }),
];
let scratch: string;
let archive: string;
let output: string[];

function write(file: string, value: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value));
  return file;
}

function read(file: string) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function seedArchive() {
  const call = { binding: "generator-agent", model: "stub", prompt_sha256: "a".repeat(64), duration_ms: 1, cost_usd: null,
    tokens: null, attempts: [{ attempt: 1, outcome: "ok", duration_ms: 1, cost_usd: null, tokens: null }] };
  const files = {
    "blueprint.json": blueprint, "brief.json": brief,
    "authors/hidden-truth.json": hiddenTruth, "authors/case-assembler/case.json": blueprint,
    "authors/case-assembler/input.json": { collaboration: { characters, routes } },
    "authors/story-editor/artifact.json": { issues: [], strengths: [] },
    "authors/story-editor/input.json": { collaboration: { blueprint } },
    "authors/character-dramaturg/artifact.json": characters,
    "authors/route-designer/artifact.json": routes,
    "authors/route-designer/input.json": { collaboration: { characters } },
    "result.json": {
      schema_version: RESULT_SCHEMA_VERSION,
      run: { id: "source", command: "generate", argv: [], started_at: "2026-12-06T19:11:54.000Z",
        ended_at: null, commit: null, tree_clean: true, bindings: {}, judge_versions: judgeVersions() },
      subject: { kind: "blueprint", id: "saved-sequential", path: "blueprint.json" }, production: { calls: [call] },
      verdicts, summary: summarize(verdicts), run_error: null, timing: null,
      rounds: [{ round: 0, path: "blueprint.json", call, verdicts, summary: summarize(verdicts), cost_usd: null, timing: null }],
    },
  };
  for (const [name, value] of Object.entries(files)) write(path.join(archive, name), value);
}

const STUB = `import fs from "node:fs";
const options = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const input = JSON.parse(fs.readFileSync(process.argv[3], "utf8"));
const id = process.env.EVAL_DIMENSION_ID;
const role = input.generation_stage?.role;
let answer;
if (id) {
  const bad = input.case.conclusions.culprit_named.text === "An unsupported claim.";
  const findings = bad && id === "cg_truth_agreement"
    ? [{ severity: "major", kind: "contradicts_timeline", ids: ["culprit_named"], explanation: "New contradiction." }] : [];
  if (options.generation && id === "cg_soundness" && input.case.conclusions.culprit_named.text === options.blueprint.conclusions.culprit_named.text)
    findings.push(options.major);
  answer = { findings, verdict: findings.length ? "fail" : "pass", reasoning: "Stub verdict." };
  if (id === "cg_soundness") {
    answer.conclusions = Object.keys(input.case.conclusions).map(conclusion_id => ({ conclusion_id, follows: "yes", note: "" }));
    answer.routes = input.routes.map(({ route }) => ({ route, skippable: [], decisive_right: true, note: "" }));
  }
  if (id === "cg_free_surface") answer.characters = Object.keys(input.case.characters).map(character_id => ({ character_id, clean: true, note: "" }));
  if (id === "cg_character_grounding") answer.characters = Object.keys(input.case.characters).map(character_id => ({ character_id, fits: true, note: "" }));
  if (id === "cg_character_knowledge") answer.characters = Object.keys(input.case.characters).map(character_id => ({ character_id, enough: true, note: "" }));
  if (id === "cg_step_sense") answer.steps = input.player_view.steps.map(({ clue_id }) => ({ clue_id, leads: "yes", note: "" }));
} else if (role === "repair-coordinator") {
  const references = [{ artifact: "blueprint", field: "conclusions.culprit_named" }];
  answer = options.mode === "blocked" ? { disposition: "blocked", references, reason: "No trace supports another proof." }
    : { disposition: "repair", owner: options.owner, targets: [input.major_findings[0].key], references, reason: "The branch overclaims.", instructions: "Correct the proof." };
} else if (role === "character-dramaturg" || role === "route-designer") {
  const current = input.collaboration.current_plan;
  answer = current ? { ...current, [role === "route-designer" ? "risks" : "notes"]: ["Reviewed."] }
    : role === "route-designer" ? options.routes : { ...options.characters };
  if (!current && role === "character-dramaturg" && !input.instructions.includes("trace_ledger")) delete answer.trace_ledger;
} else if (role === "story-editor") {
  answer = { issues: [], strengths: [] };
} else if (input.repair) {
  answer = input.repair.blueprint;
  if (options.mode === "truth") answer.truth.motive = "Changed the lock.";
  else if (options.mode === "expanded") answer.truth.timeline.push("A new event outside both repair contracts.");
  else if (options.mode === "unrelated") answer.locations.place_0.facts.push("An unrelated detail.");
  else if (options.mode === "mechanical") answer.truth.motive = options.hiddenTruth.truth.motive;
  else if (options.mode === "noop-first" && input.repair.round === 1) {
    process.stdout.write(JSON.stringify({ result: JSON.stringify(answer), total_cost_usd: 77 }));
    process.exit(0);
  }
  else answer.conclusions.culprit_named.text = options.mode === "regression" && input.repair.round === 1
    ? "An unsupported claim." : "An improved explanation.";
} else if (options.generation && role === "truth-architect") {
  answer = options.hiddenTruth;
} else if (options.generation && role === "case-assembler") {
  answer = options.blueprint;
  if (options.mode === "mechanical") answer.truth.motive = "The initial assembler changed the frozen motive.";
} else {
  throw new Error("Replay unexpectedly tried to generate a new case");
}
process.stdout.write(JSON.stringify({ result: JSON.stringify(answer), total_cost_usd: 1 }));
`;

function config(mode: string, owner: string, generation = false) {
  const options = write(path.join(scratch, "stub-options.json"), {
    mode, owner, generation, blueprint, hiddenTruth, characters, routes, major,
  });
  const stub = write(path.join(scratch, "stub.mjs"), STUB);
  const binding = { cmd: process.execPath, args: [stub, options, "{{user_message_file}}"],
    extract_path: "result", timeout_ms: 5_000, retries: 0 };
  return write(path.join(scratch, "config.json"), { "generator-agent": binding, "blueprint-judge": binding });
}

async function generate(strategy: string, mode: string, owner: string, flags: string[]) {
  const file = write(path.join(scratch, "input.brief.json"), { brief: brief.brief, size: brief.size, difficulty: brief.difficulty, coreTruth });
  const outputRoot = path.join(scratch, "generated");
  const library = path.join(scratch, "library");
  const code = await main(["generate", file, "--strategy", strategy, "--config", config(mode, owner, true),
    "--output-root", outputRoot, "--quiet", ...flags], {
    root: process.cwd(), env: { MYSTERY_CONFIG_ROOT: library },
    out: (line: string) => output.push(line), err: (line: string) => output.push(line),
  });
  const run = output.find((line) => line.startsWith("[eval] run="))?.slice("[eval] run=".length);
  if (!run) throw new Error(output.join("\n"));
  const index = read(path.join(run, "run.json"));
  const dir = path.join(run, index.subjects[0].dir);
  const result = await readResult(path.join(dir, "result.json"));
  return { code, dir, result, run, library };
}

async function replay(mode: string, owner = "case-assembler", flags: string[] = []) {
  const code = await main(["eval", "repair", "replay", archive, "--config", config(mode, owner),
    "--output-root", path.join(scratch, "replays"), "--quiet", ...flags], {
    root: process.cwd(), env: {}, out: (line: string) => output.push(line), err: (line: string) => output.push(line),
  });
  const dir = output.find((line) => line.startsWith("[eval] run="))?.slice("[eval] run=".length);
  if (!dir) throw new Error(output.join("\n"));
  return { code, dir, report: read(path.join(dir, "repair-comparison.json")) };
}

function snapshot() {
  return fs.readdirSync(archive, { recursive: true, encoding: "utf8" }).sort()
    .filter((name) => fs.statSync(path.join(archive, name)).isFile())
    .map((name) => [name, fs.readFileSync(path.join(archive, name), "utf8")]);
}

beforeEach(() => {
  scratch = fs.mkdtempSync(path.join(os.tmpdir(), "repair-replay-"));
  archive = path.join(scratch, "archive", "subject");
  output = [];
  seedArchive();
});
afterEach(() => fs.rmSync(scratch, { recursive: true, force: true }));

describe("saved sequential repair replay", () => {
  it("preserves the generalist prompt and chaining while the targeted arm rolls back and reuses valid authors", async () => {
    const original = snapshot();
    const { code, dir, report } = await replay("regression", "route-designer");
    expect(code).toBe(0);
    expect(snapshot()).toEqual(original);
    const [control, targeted] = report.arms;
    expect(control.attempts.map(({ disposition }: { disposition: string }) => disposition)).toEqual(["accepted", "accepted"]);
    expect(targeted.attempts.map(({ disposition }: { disposition: string }) => disposition)).toEqual(["rejected", "accepted"]);
    expect(targeted.attempts[0].reasons).toContain("A previously passing dimension regressed");
    expect(targeted.attempts[1].parent).toBe(contentHash(blueprint));
    expect(control.attempts[1].parent).not.toBe(contentHash(blueprint));
    expect(targeted.selected).toBe("rounds/2/blueprint.json");
    expect(read(path.join(dir, "targeted-multi-agent/selected.json")).selected).toBe(targeted.selected);
    expect(targeted.usage.production.calls).toBe(8);
    expect(targeted.usage.judging.calls).toBe(2 * selectedJudgeIds("all").length);
    const targetedRound = path.join(dir, "targeted-multi-agent", "rounds/2");
    const handoff = read(path.join(targetedRound, "authors/route-designer/input.json"));
    expect(handoff.collaboration.characters).toEqual(characters);
    expect(fs.existsSync(path.join(targetedRound, "authors/character-dramaturg"))).toBe(false);
    const controlInput = read(path.join(dir, "generalist/rounds/1/logs/repair-1.user.txt"));
    expect(Object.keys(controlInput).sort()).toEqual(["instructions", "repair", "story_brief"]);
    expect(controlInput.repair.blueprint).toEqual(blueprint);
    expect(controlInput.story_brief).toEqual(brief);
    expect(read(path.join(dir, "targeted-multi-agent", targeted.selected)).truth).toEqual(blueprint.truth);
  });

  it("rebuilds sequential descendants from a changed character plan", async () => {
    const { dir, report } = await replay("improve", "character-dramaturg", ["--repair-strategy", "targeted-multi-agent"]);
    const [targeted] = report.arms;
    expect(targeted.attempts).toHaveLength(1);
    expect(targeted.selected).toBe("rounds/1/blueprint.json");
    const stages = path.join(dir, "targeted-multi-agent/rounds/1/authors");
    const character = read(path.join(stages, "character-dramaturg/artifact.json"));
    const route = read(path.join(stages, "route-designer/artifact.json"));
    const assembled = read(path.join(stages, "case-assembler/artifact.json"));
    expect(route.consumed["character-dramaturg"]).toBe(character.hash);
    expect(assembled.consumed["route-designer"]).toBe(route.hash);
  });

  it.each(["truth", "unrelated", "blocked"])("keeps round zero when the attempt is %s", async (mode) => {
    const { code, report } = await replay(mode, "case-assembler", ["--repair", "1", "--repair-strategy", "targeted-multi-agent"]);
    expect(code).toBe(2);
    const [arm] = report.arms;
    expect(arm.selected).toBe("blueprint.json");
    expect(arm.attempts[0].disposition).toBe(mode === "blocked" ? "blocked" : "rejected");
    expect(arm.attempts[0].reasons).toEqual([{
      truth: "Mechanical validation or truth lock failed",
      unrelated: "No targeted major finding cleared on changed evidence",
      blocked: "No trace supports another proof.",
    }[mode]]);
    expect(arm.usage.judging.calls).toBe(mode === "blocked" ? 0 : selectedJudgeIds("all").length);
  });

  it("archives a control draft that preserves the core but changes expanded truth without selecting it", async () => {
    const { code, dir, report } = await replay("expanded", "case-assembler", ["--repair", "1", "--repair-strategy", "generalist"]);
    expect(code).toBe(2);
    const [arm] = report.arms;
    expect(arm.selected).toBe("blueprint.json");
    expect(arm.last_control_candidate).toBe("rounds/1/blueprint.json");
    expect(arm.attempts[0].reasons).toEqual(["truth.timeline: Must preserve the hidden truth's exact timeline"]);
    expect(read(path.join(dir, "generalist", arm.last_control_candidate)).truth.timeline).toContain(
      "A new event outside both repair contracts.",
    );
  });

  it("refuses an output root inside the archive before running models", async () => {
    const original = snapshot();
    const code = await main(["eval", "repair", "replay", archive, "--output-root", path.join(archive, "new")], {
      root: process.cwd(), env: {}, out: (line: string) => output.push(line), err: (line: string) => output.push(line),
    });
    expect(code).toBe(1);
    expect(output.join("\n")).toContain("outside the archived run");
    expect(snapshot()).toEqual(original);
  });
});

describe("targeted repair during normal generation", () => {
  it.each([
    ["multi-agent-parallel", false],
    ["multi-agent-sequential", true],
  ] as const)("is the default for %s and respects the planner dependencies", async (strategy, sequential) => {
    const { code, dir, result } = await generate(strategy, "improve", "character-dramaturg", ["--judge", "--repair", "1"]);
    expect(code, output.join("\n")).toBe(0);
    expect(result.run.attributes?.options.repair_strategy).toBe("targeted-multi-agent");
    expect(result.subject.path).toBe("rounds/1/blueprint.json");
    expect(result.rounds?.[1].verdicts.filter(({ tier }) => tier === "judge")).toHaveLength(selectedJudgeIds("all").length);
    const stages = path.join(dir, "rounds/1/authors");
    expect(fs.existsSync(path.join(stages, "route-designer"))).toBe(sequential);
    const assembled = read(path.join(stages, "case-assembler/input.json"));
    expect(assembled.collaboration.characters.notes).toEqual(["Reviewed."]);
    expect(assembled.collaboration.routes.risks).toEqual(sequential ? ["Reviewed."] : []);
    expect(read(path.join(dir, result.subject.path!)).truth).toEqual(blueprint.truth);
  });

  it("repairs a mechanical truth mismatch without scheduling judges when --judge is omitted", async () => {
    const { code, dir, result } = await generate("multi-agent", "mechanical", "route-designer", ["--repair", "1"]);
    expect(code, output.join("\n")).toBe(0);
    expect(result.rounds?.[0].verdicts[0].status).toBe("fail");
    expect(result.verdicts.map(({ id, status }) => [id, status])).toEqual([["clue_graph_valid", "pass"]]);
    expect(read(path.join(dir, result.subject.path!)).truth).toEqual(blueprint.truth);
    const route = read(path.join(dir, "rounds/1/authors/route-designer/input.json"));
    expect(route.collaboration).not.toHaveProperty("characters");
  });

  it("archives a rejected judged case and leaves round zero selected and uninstalled", async () => {
    const { code, dir, result, library } = await generate("multi-agent", "regression", "case-assembler", ["--judge", "--repair", "1", "--install"]);
    expect(code).toBe(2);
    expect(result.run_error).toBeNull();
    expect(result.subject.path).toBe("blueprint.json");
    expect(result.rounds?.[1].path).toBe("rounds/1/blueprint.json");
    expect(read(path.join(dir, "selected.json")).attempts[0].disposition).toBe("rejected");
    expect(fs.existsSync(path.join(library, "blueprints", "clue-graph", blueprint.metadata.id + ".json"))).toBe(false);
  });

  it("accounts for an unjudged attempt followed by an accepted candidate", async () => {
    const { code, run, result } = await generate("multi-agent", "noop-first", "case-assembler", ["--judge", "--repair", "2"]);
    expect(code, output.join("\n")).toBe(0);
    expect(result.subject.path).toBe("rounds/2/blueprint.json");
    expect(result.rounds?.map(({ path: file }) => file)).toEqual(["blueprint.json", "rounds/2/blueprint.json"]);
    const generators = read(path.join(run, "record.json")).calls.filter(({ role }: { role: string }) => role === "generator");
    expect(generators).toHaveLength(result.production!.calls.length);
    const unchanged = generators.filter(({ cost_usd }: { cost_usd: number }) => cost_usd === 77);
    expect(unchanged).toHaveLength(1);
    expect(unchanged[0].round).toBeNull();
  });
});
