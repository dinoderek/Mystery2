// `./dev generate` writing clue-graph cases, run in-process on stub bindings:
// briefs go through the real command, runner, registry, case validator and
// result schema. The generator is a stub agent answering each round from a
// list, and the judges a stub answering from the case it is sent; no model is
// called, and `--install` only ever writes into a temporary config root.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { buildClueGraphGenerationChatInput, ClueGraphBriefSchema } from "../../../packages/blueprint-generator/src/index.ts";
import { validateClueGraph } from "../../../packages/shared/src/clue-graph-validator.ts";
import { MAX_READING_AGE, MIN_READING_AGE, renderComplexityGuidance } from "../../../packages/shared/src/age-profile.ts";
import { readResult } from "../../../evaluation/core/result.ts";
import type { Result } from "../../../evaluation/core/result.ts";
import { judgesFor } from "../../../evaluation/core/registry.ts";
import { CLUE_GRAPH_REPAIR, parseRepair } from "../../../evaluation/generate/commands.ts";
import { REPORTS_NOTICE } from "../../../evaluation/generate/repair.ts";
import { main } from "../../../scripts/dev-cli.mjs";
import { countWords } from "../../../scripts/lib/word-budgets.mjs";
import { floors, sizedCase } from "./fixtures/clue-graph-sized.ts";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const SETUP = path.join(REPO_ROOT, "evaluation/generator-harness/setup-workspace.sh");

/** A small case at its size's floors, which the validator passes. */
const good = sizedCase(floors("small"), "small");
/** The same case one gated clue short of its size. */
const thin = sizedCase({ ...floors("small"), gated_clues: 2 }, "small");
const brief = { brief: "A missing cake at a village fete.", size: "small", difficulty: "easy" };

let dir = "";
let out: string[] = [];
let err: string[] = [];

function write(name: string, value: unknown): string {
  const file = path.join(dir, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value));
  return file;
}

/**
 * A config whose generator answers round n with `answers[n]` (exiting 1 past
 * the end) and keeps every message and system prompt it is sent under
 * `calls/<round>`, and whose judges pass every case unless named in
 * `failing`, which they fail with one major finding.
 */
function stubConfig(answers: unknown[], failing: string[] = []): string {
  const answersFile = write("answers.json", answers);
  const calls = path.join(dir, "calls");
  const generator = write(
    "generator.mjs",
    `import fs from "node:fs";
     import path from "node:path";
     const [systemFile, userFile] = process.argv.slice(2);
     const message = JSON.parse(fs.readFileSync(userFile, "utf8"));
     const round = message.repair ? message.repair.round : 0;
     const folder = path.join(${JSON.stringify(calls)}, String(round));
     fs.mkdirSync(folder, { recursive: true });
     fs.writeFileSync(path.join(folder, "message.json"), JSON.stringify(message));
     fs.writeFileSync(path.join(folder, "system.md"), fs.readFileSync(systemFile, "utf8"));
     const answers = JSON.parse(fs.readFileSync(${JSON.stringify(answersFile)}, "utf8"));
     if (round >= answers.length) process.exit(1);
     process.stdout.write(JSON.stringify({ total_cost_usd: 1, result: JSON.stringify(answers[round]) }));`,
  );
  const judge = write(
    "judge.mjs",
    `import fs from "node:fs";
     const message = JSON.parse(fs.readFileSync(process.argv[3], "utf8"));
     const graph = message.case;
     const fails = ${JSON.stringify(failing)}.includes(message.dimension_id);
     const answer = {
       findings: fails ? [{ severity: "major", kind: "contradicts_timeline", ids: [Object.keys(graph.clues)[0]], explanation: "It disagrees with the timeline." }] : [],
       verdict: fails ? "fail" : "pass",
       reasoning: fails ? "One clue disagrees with the timeline." : "Sound.",
     };
     if (message.dimension_id === "cg_soundness") {
       answer.conclusions = Object.keys(graph.conclusions).map((conclusion_id) => ({ conclusion_id, follows: "yes", note: "Follows." }));
       answer.routes = message.routes.map((each) => ({ route: each.route, skippable: [], decisive_right: true, note: "Needs every clue." }));
     }
     if (message.dimension_id === "cg_free_surface") answer.characters = Object.keys(graph.characters).map((character_id) => ({ character_id, clean: true, note: "Gives nothing away." }));
     if (message.dimension_id === "cg_character_grounding") answer.characters = Object.keys(graph.characters).map((character_id) => ({ character_id, fits: true, note: "Fits." }));
     if (message.dimension_id === "cg_character_knowledge") answer.characters = Object.keys(graph.characters).map((character_id) => ({ character_id, enough: true, note: "Enough." }));
     if (message.dimension_id === "cg_step_sense") answer.steps = message.player_view.steps.map((step) => ({ clue_id: step.clue_id, leads: "yes", note: "Leads." }));
     process.stdout.write(JSON.stringify({ result: JSON.stringify(answer) }));`,
  );
  const binding = (script: string, model: string) => ({
    cmd: process.execPath,
    args: [script, "{{system_prompt_file}}", "{{user_message_file}}"],
    extract_path: "result",
    model,
    timeout_ms: 60_000,
    retries: 0,
  });
  return write("config.json", { "generator-agent": binding(generator, "agent-model"), "blueprint-judge": binding(judge, "judge-model") });
}

function call(round: number) {
  const folder = path.join(dir, "calls", String(round));
  return {
    message: JSON.parse(fs.readFileSync(path.join(folder, "message.json"), "utf8")) as {
      story_brief: unknown;
      instructions: string;
      repair?: { round: number; blueprint: unknown; notice: string; reports: Array<{ id: string; tier: string; details?: { issues: string[] }; answer?: unknown }> };
    },
    system: fs.readFileSync(path.join(folder, "system.md"), "utf8"),
  };
}

async function generate(extra: string[], env: NodeJS.ProcessEnv = {}): Promise<number> {
  const argv = [path.join(dir, "brief.json"), "--output-root", path.join(dir, "out"), "--quiet", ...extra];
  return main(["generate", ...argv], { root: process.cwd(), out: (t: string) => out.push(t), err: (t: string) => err.push(t), env });
}

async function onlyResult(): Promise<{ result: Result; folder: string }> {
  const found = fs.readdirSync(path.join(dir, "out"), { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith("result.json") && !file.includes("rounds"));
  expect(found).toHaveLength(1);
  const file = path.join(dir, "out", found[0]);
  return { result: await readResult(file), folder: path.dirname(file) };
}

const installed = (root: string) => path.join(root, "blueprints", "clue-graph", `${good.metadata.id}.json`);

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "mystery-clue-graph-generate-"));
  out = [];
  err = [];
  write("brief.json", brief);
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("generate, clue graph", () => {
  it("gives a brief one job on the generator agent, which passes and installs", async () => {
    const root = path.join(dir, "root");
    expect(await generate(["--config", stubConfig([good]), "--install"], { MYSTERY_CONFIG_ROOT: root })).toBe(0);

    const first = call(0);
    expect(first.message.story_brief).toEqual(brief);
    expect(first.message.instructions).toContain("./case.json");
    expect(first.system).toBe((await buildClueGraphGenerationChatInput(brief as never)).systemPrompt);

    const { result } = await onlyResult();
    expect(result.verdicts).toEqual([{ id: "clue_graph_valid", tier: "mechanical", status: "pass" }]);
    expect(result.rounds?.map((round) => round.round)).toEqual([0]);
    expect(result.production?.calls.map((each) => each.binding)).toEqual(["generator-agent"]);
    expect(JSON.parse(fs.readFileSync(installed(root), "utf8"))).toEqual(good);
  });

  it("records the suite and label it was given, with who ran it and where", async () => {
    expect(await generate(["--config", stubConfig([good]), "--suite", "blueprint-loop", "--label", "three briefs"])).toBe(0);
    const { result } = await onlyResult();
    expect(result.run).toMatchObject({ suite: "blueprint-loop", label: "three briefs", host: os.hostname(), parent_run: null });
    expect(result.run.developer).toEqual(expect.any(String));
    expect(result.run.prompt_versions).toEqual({ narrator: expect.stringMatching(/^[0-9a-f]{12}$/), generator: expect.stringMatching(/^[0-9a-f]{12}$/) });
  });

  it("quotes the validator's faults to the agent in the next round, and installs the repaired case", async () => {
    const root = path.join(dir, "root");
    expect(await generate(["--config", stubConfig([thin, good]), "--install"], { MYSTERY_CONFIG_ROOT: root })).toBe(0);

    const repair = call(1).message.repair!;
    expect(repair.blueprint).toEqual(thin);
    expect(repair.notice).toBe(REPORTS_NOTICE);
    expect(repair.reports).toEqual([
      { id: "clue_graph_valid", tier: "mechanical", details: { issues: [expect.stringMatching(/^clues: Has 2 .*a small case needs/)] } },
    ]);

    const { result, folder } = await onlyResult();
    expect(result.rounds?.map((round) => round.summary.passed)).toEqual([false, true]);
    expect(JSON.parse(fs.readFileSync(path.join(folder, "blueprint.json"), "utf8"))).toEqual(thin);
    expect(JSON.parse(fs.readFileSync(installed(root), "utf8"))).toEqual(good);
  });

  it("holds the case to its brief's size", async () => {
    const elsewhere = { ...good, metadata: { ...good.metadata, size: "medium" as const } };
    expect(await generate(["--config", stubConfig([elsewhere]), "--repair", "0"])).toBe(2);
    const issues = (await onlyResult()).result.verdicts[0].details as { issues: string[] };
    expect(issues.issues).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^metadata\.size: the brief's size is "small", the case has "medium"/),
      ]),
    );
  });

  it("does not install a valid case that misses its brief's difficulty", async () => {
    write("brief.json", { ...brief, difficulty: "medium" });
    const root = path.join(dir, "root");
    expect(await generate(["--config", stubConfig([good]), "--repair", "0", "--install"], { MYSTERY_CONFIG_ROOT: root })).toBe(2);
    expect((await onlyResult()).result.verdicts[0].details).toEqual({ issues: [
      'metadata.difficulty: the brief\'s difficulty is "medium", the case has "easy"',
    ] });
    expect(fs.existsSync(installed(root))).toBe(false);
  });

  it("quotes a judge's finding the same way, and after the last round keeps the case and installs nothing", async () => {
    const root = path.join(dir, "root");
    const config = stubConfig([good, good], ["cg_truth_agreement"]);
    expect(await generate(["--config", config, "--judge", "--repair", "1", "--install"], { MYSTERY_CONFIG_ROOT: root })).toBe(2);

    const report = call(1).message.repair!.reports.find((each) => each.id === "cg_truth_agreement");
    expect(report).toMatchObject({ tier: "judge", answer: { verdict: "fail", findings: [{ severity: "major", kind: "contradicts_timeline" }] } });

    const { result, folder } = await onlyResult();
    expect(result.rounds?.map((round) => round.summary.passed)).toEqual([false, false]);
    expect(result.verdicts.filter((verdict) => verdict.tier === "judge").map((verdict) => verdict.id).sort()).toEqual([
      "cg_character_grounding",
      "cg_character_knowledge",
      "cg_free_surface",
      "cg_soundness",
      "cg_step_sense",
      "cg_truth_agreement",
    ]);
    expect(fs.existsSync(path.join(folder, "rounds", "1", "blueprint.json"))).toBe(true);
    expect(fs.existsSync(path.join(root, "blueprints"))).toBe(false);
    expect(out.join("\n")).toContain("final case did not pass every check and judge");
  });

  it("runs two repair rounds by default, then stops with the case kept", async () => {
    const root = path.join(dir, "root");
    expect(await generate(["--config", stubConfig([thin, thin, thin]), "--install"], { MYSTERY_CONFIG_ROOT: root })).toBe(2);
    const { result } = await onlyResult();
    expect(result.rounds).toHaveLength(1 + CLUE_GRAPH_REPAIR.default);
    expect(result.subject.path).toBe(path.join("rounds", "2", "blueprint.json"));
    expect(fs.existsSync(installed(root))).toBe(false);
    expect(out.join("\n")).toContain("final case did not pass the validator");
  });

  it("keeps an answer that is not a case and repairs it, rather than generating again", async () => {
    expect(await generate(["--config", stubConfig([{ title: "not a case" }, good])])).toBe(0);
    const reports = call(1).message.repair!.reports;
    expect(reports[0].details?.issues).toEqual(expect.arrayContaining([expect.stringMatching(/^format: /)]));
  });

  it("refuses a brief that is not a clue-graph brief, and options that no longer exist, before it starts", async () => {
    write("brief.json", { brief: "A missing cookie.", timeBudget: 12, culprits: 1, suspects: 1, witnesses: 1, locations: 2, redHerringTrails: 1 });
    expect(await generate([])).toBe(1);
    expect(err.join("\n")).toMatch(/is not a clue-graph brief: size: Required/);

    write("brief.json", brief);
    for (const option of [["--format", "v2"], ["--backend", "api"]]) {
      err = [];
      expect(await generate(option)).toBe(1);
      expect(err.join("\n")).toContain(`Unknown option '${option[0]}'`);
    }
  });

  it("holds --repair to a whole number of rounds, at most the limit", () => {
    expect(() => parseRepair(String(CLUE_GRAPH_REPAIR.max + 1))).toThrow(`at most ${CLUE_GRAPH_REPAIR.max} rounds`);
    expect(parseRepair(undefined)).toBe(CLUE_GRAPH_REPAIR.default);
    expect(parseRepair("0")).toBe(0);
    expect(() => parseRepair("-1")).toThrow("--repair needs a whole number");
    expect(() => parseRepair("one")).toThrow("--repair needs a whole number");
  });

  it("makes a job for every brief and model, and names each by both", async () => {
    write("second.json", { ...brief, brief: "A missing hat at a village fete." });
    const argv = [path.join(dir, "brief.json"), path.join(dir, "second.json"), "--output-root", path.join(dir, "out"), "--quiet", "--repair", "0", "--model", "m/one", "--model", "m/two", "--config", stubConfig([good])];
    expect(await main(["generate", ...argv], { root: process.cwd(), out: (t: string) => out.push(t), err: (t: string) => err.push(t), env: {} })).toBe(0);
    const results = fs.readdirSync(path.join(dir, "out"), { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith("result.json"));
    expect(results.map((file) => path.basename(path.dirname(file))).sort()).toEqual(["brief-m-one", "brief-m-two", "second-m-one", "second-m-two"]);
    const sent = await Promise.all(results.map((file) => readResult(path.join(dir, "out", file))));
    expect(sent.map((result) => result.production?.calls[0].model).sort()).toEqual(["m/one", "m/one", "m/two", "m/two"]);
    // Two models leave the recorded binding's model open.
    expect(sent[0].run.bindings["generator-agent"].model).toBeNull();
  });

  it("records the model a single-model run used on the binding, ahead of an exported AI_MODEL", async () => {
    expect(await generate(["--config", stubConfig([good]), "--model", "only/one"], { AI_MODEL: "vendor/exported" })).toBe(0);
    const { result } = await onlyResult();
    expect(result.run.bindings["generator-agent"].model).toBe("only/one");
    expect(result.production?.calls[0].model).toBe("only/one");
  });
});

describe("generate, its suite attributes", () => {
  /** Generates from the two briefs and reads back the run's attributes. */
  async function attributesOf(extra: string[]) {
    fs.rmSync(path.join(dir, "out"), { recursive: true, force: true });
    const argv = [path.join(dir, "brief.json"), path.join(dir, "second.json"), "--output-root", path.join(dir, "out"), ...extra];
    expect(await main(["generate", ...argv], { root: process.cwd(), out: (t: string) => out.push(t), err: (t: string) => err.push(t), env: {} })).toBe(0);
    const [file] = fs.readdirSync(path.join(dir, "out"), { recursive: true, encoding: "utf8" }).filter((each) => each.endsWith("result.json") && !each.includes("rounds"));
    return (await readResult(path.join(dir, "out", file))).run.attributes;
  }

  it("records each brief's hash, the repair limit, the generator and judge models and the parallelism", async () => {
    write("second.json", { ...brief, brief: "A missing hat at a village fete." });
    const config = stubConfig([good]);
    const attributes = await attributesOf(["--config", config, "--judge", "--repair", "1", "--parallelism", "2", "--suite", "blueprint-loop"]);
    expect(attributes).toEqual({
      command: "generate",
      options: { repair: 1 },
      inputs: [
        { id: "brief", hash: expect.stringMatching(/^[0-9a-f]{12}$/) },
        { id: "second", hash: expect.stringMatching(/^[0-9a-f]{12}$/) },
      ],
      judges: judgesFor("blueprint").map((entry) => entry.id).sort(),
      models: { generator: ["generator-agent:agent-model"], narrator: null, investigator: null, judge: ["blueprint-judge:judge-model"] },
      samples: null,
      concurrency: 2,
      suite: "blueprint-loop",
    });
    const [first, second] = attributes?.inputs ?? [];
    expect(first.hash).not.toBe(second.hash);

    // Output and naming options leave them equal.
    expect(await attributesOf(["--config", config, "--judge", "--repair", "1", "--parallelism", "2", "--suite", "blueprint-loop", "--quiet", "--label", "again"])).toEqual(attributes);

    // Editing one brief changes its hash alone; a model override and --model show in the generator's models.
    write("second.json", { ...brief, brief: "A missing scarf at a village fete." });
    const edited = await attributesOf(["--config", config, "--judge", "--repair", "1", "--parallelism", "2", "--suite", "blueprint-loop", "--quiet"]);
    expect(edited?.inputs[0]).toEqual(first);
    expect(edited?.inputs[1].hash).not.toBe(second.hash);
    expect(edited).toEqual({ ...attributes, inputs: [first, edited?.inputs[1]] });

    const overridden = await attributesOf(["--config", config, "--quiet", "--repair", "0", "--model-override", "generator-agent=other"]);
    expect(overridden).toMatchObject({ options: { repair: 0 }, judges: [], models: { generator: ["generator-agent:other"], judge: null }, concurrency: 1, suite: null });
    expect((await attributesOf(["--config", config, "--quiet", "--model", "m/two", "--model", "m/one"]))?.models.generator).toEqual(["generator-agent:m/one", "generator-agent:m/two"]);
  });
});

describe("generate, the rest of the run", () => {
  it("never installs without --install, and will not replace a case already in the library", async () => {
    const root = path.join(dir, "root");
    expect(await generate(["--config", stubConfig([good])], { MYSTERY_CONFIG_ROOT: root })).toBe(0);
    expect(fs.existsSync(root)).toBe(false);

    expect(await generate(["--config", stubConfig([good]), "--install"], { MYSTERY_CONFIG_ROOT: root })).toBe(0);
    fs.writeFileSync(installed(root), "{}");
    out = [];
    expect(await generate(["--config", stubConfig([good]), "--install"], { MYSTERY_CONFIG_ROOT: root })).toBe(1);
    expect(fs.readFileSync(installed(root), "utf8")).toBe("{}");
    expect(out.join("\n")).toContain("already exists");
  });

  it("breaks the run (exit 1) when the generator gives nothing to keep, recording the attempt as production", async () => {
    expect(await generate(["--config", stubConfig([])])).toBe(1);
    const { result } = await onlyResult();
    expect(result.run_error?.stage).toBe("generate");
    expect(result.subject.path).toBeNull();
    expect(result.production?.calls[0].attempts.map((attempt) => attempt.outcome)).toEqual(["exit"]);
    expect(Object.keys(result.run.bindings)).toEqual(["generator-agent"]);
  });

  it("breaks the run when a repair call gives nothing to keep, keeping the round before it", async () => {
    expect(await generate(["--config", stubConfig([thin]), "--repair", "1"])).toBe(1);
    const { result } = await onlyResult();
    expect(result.run_error?.stage).toBe("repair_round_1");
    expect(result.rounds).toHaveLength(1);
    expect(result.subject.path).toBe("blueprint.json");
    expect(result.production?.calls).toHaveLength(2);
    expect(out.join("\n")).toContain("final: broke during a repair round");
  });

  it("retries an answer that is not an object and keeps the one that is", async () => {
    const counter = path.join(dir, "attempts");
    const flaky = write(
      "flaky.mjs",
      `import fs from "node:fs";
       const second = fs.existsSync(${JSON.stringify(counter)});
       fs.writeFileSync(${JSON.stringify(counter)}, "1");
       process.stdout.write(JSON.stringify({ result: second ? ${JSON.stringify(JSON.stringify(good))} : "[]" }));`,
    );
    const config = write("flaky-config.json", {
      "generator-agent": { cmd: process.execPath, args: [flaky], extract_path: "result", model: "m", timeout_ms: 60_000, retries: 1 },
    });
    expect(await generate(["--config", config])).toBe(0);
    const { result } = await onlyResult();
    expect(result.production?.calls[0].attempts.map((attempt) => attempt.outcome)).toEqual(["invalid", "ok"]);
    expect(result.summary.passed).toBe(true);
  });

  it("prints each round's cost and the run's, and records no rounds with --repair 0", async () => {
    expect(await generate(["--config", stubConfig([thin, good])])).toBe(0);
    const printed = out.join("\n");
    expect(printed).toContain("[eval] first pass: failed (");
    expect(printed).toContain("final: passed after 1 repair round(s)");
    expect(printed).toContain("[eval] cost: round 0 $1.00, round 1 $1.00; total $2.00");
    expect(printed).toContain("[eval] run cost: $2.00");

    fs.rmSync(path.join(dir, "out"), { recursive: true });
    out = [];
    expect(await generate(["--config", stubConfig([thin]), "--repair", "0"])).toBe(2);
    expect((await onlyResult()).result.rounds).toBeUndefined();
    expect(out.join("\n")).not.toContain("run cost");
  });

  it("runs no repair round on a case that passes", async () => {
    expect(await generate(["--config", stubConfig([good]), "--repair", "3"])).toBe(0);
    expect(out.join("\n")).toContain("final: passed after 0 repair round(s)");
    expect(fs.existsSync(path.join(dir, "calls", "1"))).toBe(false);
  });

  it("generates several cases at once with --parallelism", async () => {
    expect(await generate(["--config", stubConfig([good]), "--model", "a", "--model", "b", "--model", "c", "--parallelism", "3"])).toBe(0);
    expect(fs.readdirSync(path.join(dir, "out"), { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith("result.json"))).toHaveLength(3);
  });

  describe("before it starts", () => {
    async function refused(extra: string[], config = stubConfig([good])) {
      expect(await generate(["--config", config, ...extra])).toBe(1);
      expect(fs.existsSync(path.join(dir, "out"))).toBe(false);
      return err.join("\n");
    }

    it("stops on a bad --parallelism", async () => {
      expect(await refused(["--parallelism", "0"])).toContain("--parallelism needs a positive whole number");
    });

    it("stops when the generator binding is missing from the config, naming it", async () => {
      expect(await refused([], write("only-judge.json", { "blueprint-judge": { cmd: "x", args: [], timeout_ms: 1000 } }))).toContain('has no binding "generator-agent"');
    });

    it("stops when the judge binding cannot run, before any generation", async () => {
      const config = write("broken.json", {
        "generator-agent": { cmd: process.execPath, args: [], model: "m", timeout_ms: 1000 },
        "blueprint-judge": { cmd: "no-such-wrapper-xyz", args: [], timeout_ms: 1000 },
      });
      expect(await refused(["--judge"], config)).toContain("cannot run");
    });

    it("stops on a brief that is not there, and with no brief at all, and prints its help", async () => {
      expect(await main(["generate", path.join(dir, "missing.json"), "--config", stubConfig([good])], { root: process.cwd(), out: (t: string) => out.push(t), err: (t: string) => err.push(t), env: {} })).toBe(1);
      expect(err.join("\n")).toContain("brief path not found");
      err = [];
      expect(await main(["generate", "--quiet"], { root: process.cwd(), out: (t: string) => out.push(t), err: (t: string) => err.push(t), env: {} })).toBe(1);
      expect(err.join("\n")).toContain("expected at least 1 argument");
      out = [];
      expect(await main(["generate", "--help"], { root: process.cwd(), out: (t: string) => out.push(t), err: (t: string) => err.push(t), env: {} })).toBe(0);
      expect(out.join("\n")).toContain("--install");
      expect(out.join("\n")).not.toContain("--backend");
    });
  });
});

describe("the brief and the generated case carry no reading age", () => {
  it("refuses a brief with a targetAge, naming it", async () => {
    expect(ClueGraphBriefSchema.safeParse({ ...brief, targetAge: 8 }).error?.issues.map((issue) => issue.message)).toEqual([
      expect.stringContaining("'targetAge'"),
    ]);
    await expect(buildClueGraphGenerationChatInput({ ...brief, targetAge: 8 } as never)).rejects.toMatchObject({ code: "INVALID_STORY_BRIEF" });
  });

  it("is not told to set one, and passes the validator without one", async () => {
    const { userMessageContent } = await buildClueGraphGenerationChatInput(brief as never);
    expect(userMessageContent).not.toMatch(/target_?age/i);
    expect(good.metadata).not.toHaveProperty("target_age");
    expect(validateClueGraph(good)).toEqual(good);
  });
});

describe("the clue-graph generator prompt", () => {
  it("builds from the brief and truth through clues and argument before withholding, opening, people and pictures", async () => {
    const { systemPrompt, userMessageContent } = await buildClueGraphGenerationChatInput(brief as never);
    const method = systemPrompt.split("## The order of work")[1].split("## How to check")[0];
    expect([...method.matchAll(/^\d\. \*\*(.+?)\*\*/gm)].map((match) => match[1])).toEqual([
      "The brief.", "The truth.", "Traces into clues.", "The argument.",
      "Holding back.", "The opening.", "The people.", "Check, then the pictures.",
    ]);
    const message = JSON.parse(userMessageContent);
    expect(message.story_brief.difficulty).toBe(brief.difficulty);
    expect(message.instructions).toContain("metadata.difficulty to difficulty");
  });

  it("is at most 2,000 words and carries no reading-age guidance, only the solver's age as direction", async () => {
    const { systemPrompt } = await buildClueGraphGenerationChatInput(brief as never);
    expect(countWords(systemPrompt)).toBeLessThanOrEqual(2000);
    expect(systemPrompt).toContain("an easy case can be solved by an 8-year-old most times");
    for (let age = MIN_READING_AGE; age <= MAX_READING_AGE; age += 1) {
      for (const line of renderComplexityGuidance(age).split("\n").filter((each) => each.trim().length > 20)) {
        expect(systemPrompt).not.toContain(line.trim());
      }
    }
  });
});

describe("the clue-graph workspace", () => {
  function workspace(caseValue: unknown, briefValue: unknown) {
    const target = path.join(dir, "workspace");
    const setup = spawnSync("bash", [SETUP, target], { encoding: "utf8" });
    expect(setup.status, setup.stderr).toBe(0);
    fs.writeFileSync(path.join(target, "brief.json"), JSON.stringify({ story_brief: briefValue, instructions: "x" }));
    fs.writeFileSync(path.join(target, "case.json"), JSON.stringify(caseValue));
    return target;
  }

  const run = (target: string, script: string) =>
    spawnSync(process.execPath, [path.join("scripts", script), "./case.json"], { cwd: target, encoding: "utf8" });

  it("holds the prompt, the model, examples and a validator command that runs", () => {
    const target = workspace(good, brief);
    for (const file of ["CLAUDE.md", "prompts/generator-prompt.md", "docs/clue-graph.md", "schema/clue-graph-schema.ts", "examples/dragon-crown.json"]) {
      expect(fs.existsSync(path.join(target, file)), file).toBe(true);
    }
    const passed = run(target, "validate-case.ts");
    expect(passed.status, passed.stderr).toBe(0);
    expect(run(target, "print-clue-graph-trails.mjs").stdout).toContain("trails");
  });

  it("checks a case elsewhere in the workspace against the workspace's brief", () => {
    const target = workspace(good, brief);
    const checked = spawnSync(process.execPath, ["scripts/validate-case.ts", "examples/dragon-crown.json"], { cwd: target, encoding: "utf8" });
    // The hand-written case has no size, so it does not fit a small brief.
    expect(checked.status).toBe(1);
    expect(checked.stderr).toContain("metadata.size: the brief's size is \"small\"");
  });

  it("fails a case its brief does not fit, naming the field", () => {
    const failed = run(workspace(good, { ...brief, size: "medium" }), "validate-case.ts");
    expect(failed.status).toBe(1);
    expect(failed.stderr).toContain(`metadata.size: the brief's size is "medium", the case has "small"`);
  });

  it("refuses a workspace that already exists, and an unknown format argument", () => {
    const target = workspace(good, brief);
    const again = spawnSync("bash", [SETUP, target], { encoding: "utf8" });
    expect(again.status).toBe(2);
    expect(again.stderr).toContain("refusing to overwrite existing workspace");
    const other = spawnSync("bash", [SETUP, path.join(dir, "other"), "unknown"], { encoding: "utf8" });
    expect(other.status).toBe(1);
    expect(other.stderr).toContain("usage:");
  });
});
