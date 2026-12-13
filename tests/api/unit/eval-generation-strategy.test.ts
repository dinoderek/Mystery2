import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { coreTruthIssues, projectHiddenTruth } from "../../../packages/blueprint-generator/src/hidden-truth.ts";
import { readResult } from "../../../evaluation/core/result.ts";
import { generationStrategies, lockBrief, readHiddenTruth } from "../../../evaluation/generate/strategy.ts";
import { roundCosts } from "../../../evaluation/generate/repair.ts";
import { main } from "../../../scripts/dev-cli.mjs";
import { floors, sizedCase } from "./fixtures/clue-graph-sized.ts";

const good = sizedCase(floors("small"), "small");
const seed = projectHiddenTruth(good);
const brief = { brief: "A missing cake at a village fete.", size: "small" as const, difficulty: "easy" as const };
let scratch = "";
let output: string[] = [];

function write(name: string, value: unknown): string {
  const file = path.join(scratch, name);
  fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value));
  return file;
}

function stubConfig(changeTruth = false): string {
  const answer = write("answer.json", good);
  const script = write("author.mjs", `import fs from 'node:fs';
import path from 'node:path';
const message = JSON.parse(fs.readFileSync(process.argv[3], 'utf8'));
fs.mkdirSync(process.env.EVAL_RUN_DIR, {recursive:true});
fs.writeFileSync(path.join(process.env.EVAL_RUN_DIR, 'received.json'), JSON.stringify(message));
const good = JSON.parse(fs.readFileSync(${JSON.stringify(answer)}, 'utf8'));
const stage = message.generation_stage?.role;
let value = good;
if (stage === 'truth-architect') value = ${JSON.stringify(seed)};
if (stage === 'character-dramaturg') value = {characters:[{id:Object.keys(good.characters)[0],personality:'curious',want:'a happy fete',fear:'blame',truthful_account:['Was at the fete.'],secret_or_misunderstanding:'A small mistake.',lie_and_retraction:[]}],notes:[]};
if (stage === 'character-dramaturg' && message.instructions.includes('trace_ledger')) value.trace_ledger = [{event_ref:[message.story_brief.hiddenTruth.truth.timeline[0]].map(e=>typeof e==='string'?e:e.fact)[0],observation:'A trace',source:'A witness',proves:'An observation',does_not_prove:'Identity',alternative_explanations:[]}];
if (stage === 'route-designer') value = {routes:[1,2].map(n=>({id:'route-'+n,approach:'Evidence route '+n,steps:[{action:'Ask a witness',discovery:'An observation',inference:'Opportunity'}],independent_of_confession:true})),innocent_clearings:[],red_herrings:[],risks:[]};
if (stage === 'story-editor') value = {issues:[],strengths:['Two evidence routes.']};
if (${changeTruth} && (!stage || stage === 'case-assembler') && !message.repair) value = {...good,truth:{...good.truth,motive:'A changed and forbidden motive.'}};
process.stdout.write(JSON.stringify({result:JSON.stringify(value),total_cost_usd:1}));`);
  return write("config.json", { "generator-agent": {
    cmd: process.execPath, args: [script, "{{system_prompt_file}}", "{{user_message_file}}"],
    extract_path: "result", model: "same-test-model", timeout_ms: 60_000, retries: 0,
  } });
}

async function generate(args: string[], changeTruth = false, storyBrief: typeof brief & { coreTruth?: typeof seed } = brief) {
  return main(["generate", write("brief.json", storyBrief), "--config", stubConfig(changeTruth), "--output-root", path.join(scratch, "out"), "--quiet", ...args], {
    root: process.cwd(), env: {}, out: (line: string) => output.push(line), err: (line: string) => output.push(line),
  });
}

function filesEnding(name: string): string[] {
  return fs.readdirSync(path.join(scratch, "out"), { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(name)).map((file) => path.join(scratch, "out", file));
}

beforeEach(() => { scratch = fs.mkdtempSync(path.join(os.tmpdir(), "mystery-strategies-")); output = []; });
afterEach(() => { fs.rmSync(scratch, { recursive: true, force: true }); });

describe("generation strategies through the real command", () => {
  it("gives all three methods exactly the same projected truth and records a comparison", async () => {
    expect(await generate(["--compare", "--truth", write("source-case.json", good), "--repair", "0"])).toBe(0);
    const results = await Promise.all(filesEnding("result.json").map(readResult));
    expect(results).toHaveLength(3);
    expect(results.map((result) => result.production!.calls.length).sort()).toEqual([1, 4, 4]);
    for (const file of filesEnding("received.json")) {
      const message = JSON.parse(fs.readFileSync(file, "utf8"));
      expect(message.story_brief.hiddenTruth).toEqual(seed);
      expect(message.story_brief.hiddenTruth).not.toHaveProperty("clues");
      expect(message.story_brief.hiddenTruth).not.toHaveProperty("conclusions");
      expect(message.story_brief.hiddenTruth.characters[Object.keys(seed.characters)[0]]).not.toHaveProperty("account");
    }
    const reports = filesEnding("comparison.json");
    expect(reports).toHaveLength(1);
    expect(JSON.parse(fs.readFileSync(reports[0], "utf8"))).toMatchObject({ comparable: true });
    expect(output.join("\n")).toContain("comparison.md");
  });

  it("allows the three strategies to expand a shared core and freezes each result", async () => {
    const core = { ...seed, truth: { ...seed.truth, timeline: seed.truth.timeline.slice(0, 1) }, characters: Object.fromEntries(Object.entries(seed.characters).filter(([, person]) => person.role === "culprit")) };
    expect(coreTruthIssues(seed, core)).toEqual([]);
    expect(await generate(["--compare", "--repair", "0"], false, { ...brief, coreTruth: core })).toBe(0);
    const [reportPath] = filesEnding("comparison.json");
    const report = JSON.parse(fs.readFileSync(reportPath, "utf8"));
    expect(report).toMatchObject({ comparable: true, truth_mode: "creative-expansion", truth_seed: core });
    expect(report.arms).toHaveLength(3);
    expect(report.arms.every((arm: { final: { truth_sha256: string | null } }) => arm.final.truth_sha256 !== null)).toBe(true);
    expect(coreTruthIssues({ ...seed, truth: { ...seed.truth, motive: "Changed" } }, core)).not.toEqual([]);
    expect(() => lockBrief({ ...brief, coreTruth: core }, seed, true)).toThrow("Creative expansion");
  });

  it("repairs a changed truth while preserving team calls in their first round", async () => {
    expect(await generate(["--strategy", "multi-agent", "--repair-strategy", "generalist", "--truth", write("seed.json", seed), "--repair", "1"], true)).toBe(0);
    const [file] = filesEnding("result.json");
    const result = await readResult(file);
    expect(result.rounds).toHaveLength(2);
    expect(result.rounds![0].summary.passed).toBe(false);
    expect(JSON.stringify(result.rounds![0].verdicts)).toContain("truth.motive");
    expect(result.rounds![0].calls).toHaveLength(4);
    expect(result.production!.calls).toHaveLength(5);
    expect(roundCosts(result)).toEqual([{ label: "round 0", cost: 4 }, { label: "round 1", cost: 1 }]);
    expect(result.summary.passed).toBe(true);
    const finalCase = JSON.parse(fs.readFileSync(path.join(path.dirname(file), result.subject.path!), "utf8"));
    expect(projectHiddenTruth(finalCase)).toEqual(seed);
  });

  it("starts from a given case: no generation, round 0 checks it and repair fixes it", async () => {
    const broken: Record<string, unknown> = { ...good };
    delete broken.common_knowledge;
    const code = await generate(["--from", write("broken.json", broken), "--repair", "1"]);
    expect(code).toBe(0);
    const [file] = filesEnding("result.json");
    const result = await readResult(file);
    expect(result.rounds).toHaveLength(2);
    expect(result.rounds![0].summary.passed).toBe(false);
    expect(result.production!.calls).toHaveLength(1);
    const [received] = filesEnding("received.json");
    expect(JSON.parse(fs.readFileSync(received, "utf8")).repair.blueprint).toEqual(broken);
    expect(result.summary.passed).toBe(true);
  });

  it("refuses --from with more than one case to make", async () => {
    expect(await generate(["--from", write("case.json", good), "--strategy", "multi-agent"])).toBe(1);
    expect(output.join("\n")).toContain("--from repairs one case");
  });

  it("locks the architect's truth for checks and repair when none was supplied", async () => {
    expect(await generate(["--strategy", "multi-agent", "--repair-strategy", "generalist", "--repair", "1"], true)).toBe(0);
    const result = await readResult(filesEnding("result.json")[0]);
    expect(result.rounds![0].calls).toHaveLength(5);
    expect(result.rounds![0].summary.passed).toBe(false);
    expect(result.summary.passed).toBe(true);
    const repair = filesEnding("received.json").map((file) => JSON.parse(fs.readFileSync(file, "utf8"))).find((message) => message.repair);
    expect(repair.story_brief.hiddenTruth).toEqual(seed);
  });
});

describe("comparison input safeguards", () => {
  it("rejects missing or ambiguous strategy choices before starting a run", async () => {
    expect(await generate(["--compare"])).toBe(1);
    expect(fs.existsSync(path.join(scratch, "out"))).toBe(false);
    expect(output.join("\n")).toContain("all strategies receive the same facts");
    expect(() => generationStrategies({ strategy: "ensemble" })).toThrow("multi-agent-sequential");
    expect(generationStrategies({ strategy: "multi-agent-parallel" })).toEqual(["multi-agent"]);
    expect(generationStrategies({ strategy: "multi-agent-sequential" })).toEqual(["multi-agent-sequential"]);
    expect(() => generationStrategies({ compare: true, strategy: "single-agent" })).toThrow("omit --strategy");
    expect(() => generationStrategies({ compare: true, install: true })).toThrow("chosen candidate");
  });

  it("refuses a conflicting truth and malformed seeds, preserving explicit brief input", async () => {
    const changed = { ...seed, truth: { ...seed.truth, motive: "Changed" } };
    expect(() => lockBrief({ ...brief, hiddenTruth: seed }, changed, true)).toThrow("disagrees");
    expect(lockBrief({ ...brief, hiddenTruth: seed }, undefined, true).hiddenTruth).toEqual(seed);
    await expect(readHiddenTruth(write("bad-seed.json", { ...seed, clues: good.clues }))).rejects.toThrow("not a valid truth seed");
    await expect(readHiddenTruth(true)).rejects.toThrow("needs a hidden-truth seed");
  });
});
