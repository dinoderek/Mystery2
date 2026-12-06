/** Paired authoring evaluation, with real graph routing and recorded stub calls. */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ClueGraphBriefSchema } from "../../../packages/blueprint-generator/src/clue-graph-brief.ts";
import { projectHiddenTruth } from "../../../packages/blueprint-generator/src/hidden-truth.ts";
import { validateClueGraph } from "../../../packages/shared/src/clue-graph-validator.ts";
import { ModelCallSchema, ResultSchema, RESULT_SCHEMA_VERSION, summarize } from "../../../evaluation/core/result.ts";
import type { ModelCall, Result, Verdict } from "../../../evaluation/core/result.ts";
import { generationCost, measureHumanRoutes } from "../../../evaluation/generate/comparison-metrics.ts";
import { writeGenerationComparison } from "../../../evaluation/generate/comparison.ts";
import type { ComparisonArmInput } from "../../../evaluation/generate/comparison.ts";
import { floors, sizedCase } from "./fixtures/clue-graph-sized.ts";

const brief = ClueGraphBriefSchema.parse({ brief: "Something is missing from the village fete.", size: "small" });
const good = validateClueGraph(sizedCase(floors("small"), "small"));
const seed = projectHiddenTruth(good);
const binding = { cmd: "fixture-model", args: ["--json"], extract_path: null, model: "same-model", timeout_ms: 60_000, retries: 1 };
const greenhouse = () => validateClueGraph(JSON.parse(fs.readFileSync("blueprints/clue-graph/greenhouse-prizewinner.json", "utf8")));
const passed: Verdict[] = [{ id: "clue_graph_valid", tier: "mechanical", status: "pass" }];
const failed: Verdict[] = [{ id: "clue_graph_valid", tier: "mechanical", status: "fail", details: { issues: ["Fixed truth changed."] } }];
let directory: string;

beforeEach(() => { directory = fs.mkdtempSync(path.join(os.tmpdir(), "generation-comparison-")); });
afterEach(() => { fs.rmSync(directory, { recursive: true, force: true }); });

function call(cost = 1, extra: Partial<ModelCall> = {}): ModelCall {
  const tokens = { input: 100, output: 50, cache_read: 0, cache_write: 0 };
  return ModelCallSchema.parse({
    binding: "generator-agent", model: "same-model", prompt_sha256: "a".repeat(64),
    duration_ms: 10, cost_usd: cost, tokens,
    attempts: [{ attempt: 1, outcome: "ok", duration_ms: 10, cost_usd: cost, tokens }],
    ...extra,
  });
}

function result(id: string, production = [call()], verdicts = passed, extra: Partial<Result> = {}): Result {
  return ResultSchema.parse({
    schema_version: RESULT_SCHEMA_VERSION,
    run: {
      id: "paired-run", command: "generate", argv: [], started_at: "2026-12-05T12:00:00.000Z",
      ended_at: null, commit: "fixture", tree_clean: true,
      bindings: { "generator-agent": binding, "blueprint-judge": binding }, judge_versions: { cg_soundness: 1 },
    },
    subject: { kind: "blueprint", id, path: "blueprint.json" },
    production: { calls: production }, verdicts, summary: summarize(verdicts, extra.run_error ?? null),
    run_error: null, timing: { total_ms: 30, stages: [] }, ...extra,
  });
}

function storeArm(strategy: ComparisonArmInput["strategy"], blueprint: unknown = good, made = result(strategy)): ComparisonArmInput {
  const dir = path.join(directory, strategy);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "blueprint.json"), JSON.stringify(blueprint));
  fs.writeFileSync(path.join(dir, "brief.json"), JSON.stringify(brief));
  fs.writeFileSync(path.join(dir, "result.json"), JSON.stringify(made));
  return { strategy, directory: dir, result: made };
}

function compare(arms: ComparisonArmInput[]) {
  return writeGenerationComparison({ directory, brief, truthSeed: seed, arms, settings: { repair: 1, judge: false, model: "same-model" } });
}

describe("routes available to the human detective", () => {
  it("costs minimal evidence sets using actual turns, with distinct confession-free alternatives", () => {
    const { metrics, validation_issues } = measureHumanRoutes(greenhouse());
    expect(validation_issues).toEqual([]);
    expect(metrics).toMatchObject({
      feasible_routes: 3, no_confession_routes: 2, cheapest_turns: 5,
      cheapest_no_confession_turns: 5, no_confession_turns_spare: 19,
      common_no_confession_leaves: ["clue_dobbs_crash_time", "clue_thorne_mia_cake"],
      enumeration_at_limit: false,
    });
    expect(metrics?.routes.map(({ clues, turns }) => [clues.length, turns])).toEqual([[1, 8], [3, 5], [6, 8]]);
  });

  it("counts a confession needed to reveal a hidden spot even when it is absent from the conclusion leaves", () => {
    const graph = greenhouse();
    graph.locations.greenhouse.spots.push({ ...graph.locations.greenhouse.spots[0], name: "under the bench", revealed_by: "toby_confession" });
    const hammer = structuredClone(graph.clues.clue_welly_prints);
    if (hammer.kind !== "evidence") throw new Error("fixture's print is evidence");
    hammer.fact = "A hammer bearing Toby's name is under the bench.";
    hammer.source.spot = "under the bench";
    graph.clues.hammer = hammer;
    graph.conclusions.culprit_toby.rule = { any: [{ all: ["hammer", "clue_welly_prints"] }, { all: ["hammer", "mia_cleared"] }] };
    const analysis = measureHumanRoutes(graph);
    expect(analysis.structural_issues).toEqual([]);
    expect(analysis.validation_issues).toContain('conclusions.culprit_toby.rule: Conclusion "culprit_toby" has no route within the turn budget without the confession');
    expect(analysis.metrics?.routes.every((route) => route.confession)).toBe(true);
    expect(analysis.metrics).toMatchObject({ no_confession_routes: 0, cheapest_no_confession_turns: null, no_confession_turns_spare: null });
  });

  it("does not mistake duplicate rules or supersets for additional routes", () => {
    const graph = greenhouse();
    const rule = graph.conclusions.culprit_toby.rule;
    graph.conclusions.culprit_toby.rule = { any: [rule, structuredClone(rule), { all: [rule, "clue_boot_prints"] }] };
    expect(measureHumanRoutes(graph).metrics?.feasible_routes).toBe(3);
  });

  it("keeps malformed or cyclic graphs out of the route enumerator", () => {
    const graph = greenhouse();
    graph.conclusions.culprit_toby.rule = "culprit_toby";
    const analysis = measureHumanRoutes(graph);
    expect(analysis.metrics).toBeNull();
    expect(analysis.structural_issues.length).toBeGreaterThan(0);
    expect(measureHumanRoutes(null).metrics).toBeNull();
  });
});

describe("actual multi-agent generation cost", () => {
  it("counts team production, repair and each round's judges once", () => {
    const planning = call(1), writing = call(2), repair = call(3);
    const judge0: Verdict = { id: "cg_soundness", tier: "judge", status: "pass", call: call(4, { binding: "blueprint-judge" }) };
    const judge1: Verdict = { ...judge0, call: call(5, { binding: "blueprint-judge" }) };
    const firstVerdicts = [...failed, judge0], finalVerdicts = [...passed, judge1];
    const made = result("team", [planning, writing, repair], finalVerdicts, {
      subject: { kind: "blueprint", id: "team", path: "rounds/1/blueprint.json" },
      rounds: [
        { round: 0, path: "blueprint.json", call: writing, verdicts: firstVerdicts, summary: summarize(firstVerdicts), cost_usd: 7, timing: null },
        { round: 1, path: "rounds/1/blueprint.json", call: repair, verdicts: finalVerdicts, summary: summarize(finalVerdicts), cost_usd: 8, timing: null },
      ],
    });
    expect(generationCost(made)).toMatchObject({
      production: { calls: 3, cost_usd: 6 }, judging: { calls: 2, cost_usd: 9 },
      total: { calls: 5, attempts: 5, cost_usd: 15, tokens: { input: 500, output: 250 } }, elapsed_ms: 30,
    });
  });

  it("retains partial reported costs while marking failed/retried attempts' missing usage unknown", () => {
    const partial = call(1, {
      tokens: null,
      attempts: [
        { attempt: 1, outcome: "timeout", duration_ms: 10, cost_usd: null, tokens: null },
        { attempt: 2, outcome: "ok", duration_ms: 10, cost_usd: 1, tokens: null },
      ],
    });
    expect(generationCost(result("partial", [partial])).total).toMatchObject({
      calls: 1, attempts: 2, retries: 1, reported_cost_usd: 1, cost_usd: null,
      unreported_cost_attempts: 1, tokens: null, unreported_token_attempts: 2,
    });
  });

  it("records zero spend when no judge was called", () => {
    expect(generationCost(result("unjudged")).judging).toMatchObject({ calls: 0, attempts: 0, cost_usd: 0, unreported_cost_attempts: 0 });
  });
});

describe("paired generated artifacts", () => {
  it("writes a reviewable comparison without altering either generated case", async () => {
    const single = storeArm("single-agent");
    const team = storeArm("multi-agent", good, result("multi-agent", [call(), call(), call()]));
    const before = fs.readFileSync(path.join(team.directory, "blueprint.json"), "utf8");
    const report = await compare([team, single]);
    expect(report.comparable).toBe(true);
    expect(report.first_pass_comparable).toBe(true);
    expect(report.truth_sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(report.arms.map((arm) => arm.strategy)).toEqual(["single-agent", "multi-agent"]);
    expect(report.arms.map((arm) => arm.cost.production.calls)).toEqual([1, 3]);
    expect(report.arms[0].result_path).toBe("single-agent/result.json");
    expect(JSON.parse(fs.readFileSync(path.join(directory, "comparison.json"), "utf8"))).toEqual(report);
    const text = fs.readFileSync(path.join(directory, "comparison.md"), "utf8");
    expect(text).toContain("The detective remains human");
    expect(text).toContain("does not give them equal computation");
    expect(fs.readFileSync(path.join(team.directory, "blueprint.json"), "utf8")).toBe(before);
  });

  it("exposes changed truth and identities instead of declaring a fair comparison", async () => {
    const changed = structuredClone(good);
    changed.truth.motive = "A different reason.";
    changed.characters.culprit.name = "A different person";
    const report = await compare([storeArm("single-agent"), storeArm("multi-agent", changed)]);
    expect(report.comparable).toBe(false);
    expect(report.arms[1].final.passed).toBe(false);
    expect(report.comparability_issues.join("\n")).toContain("truth.motive");
    expect(report.comparability_issues.join("\n")).toContain("characters.culprit.name");
  });

  it("keeps first-pass failures visible after a repair restores the common truth", async () => {
    const changed = structuredClone(good);
    changed.truth.motive = "Changed during generation.";
    const initial = call(), repaired = call();
    const made = result("single-agent", [initial, repaired], passed, {
      subject: { kind: "blueprint", id: "single-agent", path: "rounds/1/blueprint.json" },
      rounds: [
        { round: 0, path: "blueprint.json", call: initial, verdicts: failed, summary: summarize(failed), cost_usd: 1, timing: null },
        { round: 1, path: "rounds/1/blueprint.json", call: repaired, verdicts: passed, summary: summarize(passed), cost_usd: 1, timing: null },
      ],
    });
    const single = storeArm("single-agent", changed, made);
    fs.mkdirSync(path.join(single.directory, "rounds/1"), { recursive: true });
    fs.writeFileSync(path.join(single.directory, "rounds/1/blueprint.json"), JSON.stringify(good));
    const report = await compare([single, storeArm("multi-agent")]);
    expect(report).toMatchObject({ comparable: true, first_pass_comparable: false });
    expect(report.arms[0]).toMatchObject({ repairs_completed: 1, first_pass: { passed: false }, final: { passed: true } });
  });

  it("records changed models, mismatched briefs and missing cases as limitations", async () => {
    const single = storeArm("single-agent");
    const team = storeArm("multi-agent", good, result("team", [call(1, { model: "other-model" })]));
    fs.writeFileSync(path.join(team.directory, "brief.json"), JSON.stringify({ ...brief, size: "large" }));
    fs.rmSync(path.join(team.directory, "blueprint.json"));
    const report = await compare([single, team]);
    expect(report.comparable).toBe(false);
    expect(report.comparability_issues.join("\n")).toContain("generator_models");
    expect(report.comparability_issues.join("\n")).toContain("stored brief differs");
    expect(report.arms[1].final.artifact_error).toContain("cannot read generated case");
  });

  it("does not call equal model names comparable when their actual bindings differ or are missing", async () => {
    const single = storeArm("single-agent");
    const teamResult = result("multi-agent");
    teamResult.run.bindings["generator-agent"] = { ...binding, args: ["--different-context"] };
    const team = storeArm("multi-agent", good, teamResult);
    let report = await compare([single, team]);
    expect(report.comparable).toBe(false);
    expect(report.comparability_issues).toContain("The arms differ in generator_bindings.");
    teamResult.run.bindings = {};
    report = await compare([single, team]);
    expect(report.comparability_issues.join("\n")).toContain("configuration was not recorded");
  });

  it("reports semantic finding severities for both first and final judgments", async () => {
    const verdicts: Verdict[] = [...passed, {
      id: "cg_soundness", tier: "judge", status: "fail", call: call(1, { binding: "blueprint-judge" }),
      findings: [{ severity: "major", explanation: "The clue does not identify this suspect." }, { severity: "minor" }, { severity: "minor" }],
    }];
    const single = storeArm("single-agent", good, result("single-agent", [call()], verdicts));
    const teamResult = result("multi-agent", [call()], verdicts);
    teamResult.run.bindings["blueprint-judge"] = { ...binding, retries: 2 };
    const report = await compare([single, storeArm("multi-agent", good, teamResult)]);
    expect(report.comparability_issues).toContain("The arms differ in judge_bindings.");
    expect(report.arms[0].first_pass.verdicts[1].finding_counts).toEqual({ total: 3, major: 1, minor: 2, other: 0 });
    expect(report.arms[0].final.passed).toBe(false);
    expect(fs.readFileSync(path.join(directory, "comparison.md"), "utf8")).toContain("1 major / 2 minor / 0 other");
  });

  it("compares all three arms and detects differences in the third", async () => {
    const single = storeArm("single-agent");
    const parallel = storeArm("multi-agent");
    const sequential = storeArm("multi-agent-sequential", good, result("sequential", [call(1, { model: "other-model" })]));
    const report = await compare([sequential, parallel, single]);
    expect(report.arms.map((arm) => arm.strategy)).toEqual(["single-agent", "multi-agent", "multi-agent-sequential"]);
    expect(report.comparable).toBe(false);
    expect(report.comparability_issues).toContain("The arms differ in generator_models.");
  });

  it("requires both strategies and refuses case paths outside a subject", async () => {
    const single = storeArm("single-agent");
    await expect(compare([single, single])).rejects.toThrow("one single-agent arm and one multi-agent arm");
    const team = storeArm("multi-agent", good, result("team", [call()], passed, { subject: { kind: "blueprint", id: "team", path: "../outside.json" } }));
    const report = await compare([single, team]);
    expect(report.arms[1].final.artifact_error).toContain("leaves its subject directory");
  });
});
