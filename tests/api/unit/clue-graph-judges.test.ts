// The six judges of a clue-graph case (`evaluation/dimensions/cg-*.md`): which
// blueprints get them, what each is sent, what answers they accept, the
// player's view the step judge reads, and the break library they are scored on.
// The exact prompts are pinned by the snapshot tests; no model is called.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { MIN_READING_AGE } from "../../../packages/shared/src/age-profile.ts";
import { validateClueGraph } from "../../../packages/shared/src/clue-graph-validator.ts";
import type { ClueGraphCase } from "../../../packages/shared/src/clue-graph-schema.ts";
import { BREAKS_DIR, BreakEntrySchema, FAULT_IDS, brokenCopy, catches, loadBreaks, loadLibrary, readCase, staleChanges } from "../../../evaluation/blueprint/breaks.ts";
import { clueWaves, playerView } from "../../../evaluation/blueprint/player-view.ts";
import { briefIssues, runClueGraphChecks } from "../../../evaluation/checks/clue-graph-case.ts";
import { COMMANDS } from "../../../evaluation/commands.ts";
import { runEval } from "../../../evaluation/core/dispatch.ts";
import { timelineIds } from "../../../evaluation/core/judge-id-checks.ts";
import { loadJudge } from "../../../evaluation/core/judge-loader.ts";
import { validateJudgeAnswer } from "../../../evaluation/core/judge-output.ts";
import { composeJudgeSystemPrompt } from "../../../evaluation/core/judge-prompt.ts";
import { checksFor, judgesFor } from "../../../evaluation/core/registry.ts";
import { readResult } from "../../../evaluation/core/result.ts";
import { readRunIndex } from "../../../evaluation/core/run-folder.ts";
import { z } from "zod";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = process.cwd();
const STUB = path.join(HERE, "eval-snapshot-stub.mjs");
const ANSWERS = JSON.parse(fs.readFileSync(path.join(HERE, "fixtures", "eval-snapshot-answers.json"), "utf8")) as Record<
  string,
  Record<string, unknown>
>;
const CASE_JUDGES = [
  "cg_soundness",
  "cg_truth_agreement",
  "cg_character_grounding",
  "cg_character_knowledge",
  "cg_free_surface",
  "cg_step_sense",
];

function story(id: string): ClueGraphCase {
  return validateClueGraph(JSON.parse(fs.readFileSync(path.join(ROOT, "blueprints", "clue-graph", `${id}.json`), "utf8")));
}

const greenhouse = story("greenhouse-prizewinner");
const dragon = story("dragon-crown");

describe("which blueprints get the clue-graph judges", () => {
  it("gives a case its own check and six judges, and nothing else", () => {
    expect(judgesFor("blueprint").map((j) => j.id)).toEqual(CASE_JUDGES);
    expect(checksFor("blueprint").map((c) => c.id)).toEqual(["clue_graph_valid"]);
  });

  it("fails every one on a major finding, and sends only the step judge the player's view", () => {
    for (const judge of judgesFor("blueprint")) {
      expect(judge.verdict, judge.id).toBe("major_findings");
      expect(judge.playerView === true, judge.id).toBe(judge.id === "cg_step_sense");
      expect(judge.prompt).toMatchObject({ preamble: "evaluation/prompts/clue-graph-judge-system.md" });
    }
  });
});

describe("the case check", () => {
  it("passes a valid case and lists each issue of an invalid one by its path", () => {
    expect(runClueGraphChecks({ blueprintCandidate: greenhouse })).toEqual([
      { id: "clue_graph_valid", kind: "mechanical", status: "pass", details: null },
    ]);
    const broken = structuredClone(greenhouse) as { clues: Record<string, { source: Record<string, string> }> };
    broken.clues.clue_boot_prints.source.location = "moon";
    const [check] = runClueGraphChecks({ blueprintCandidate: broken });
    expect(check.status).toBe("fail");
    expect((check.details as { issues: string[] }).issues).toEqual(
      expect.arrayContaining([expect.stringMatching(/^clues\.clue_boot_prints\.source\.location: .*moon/)]),
    );
  });
});

describe("each judge's prompt and answer", () => {
  it.each(CASE_JUDGES)("%s is its brief on the clue-graph preamble, stating what code checks", async (id) => {
    const definition = await loadJudge(id);
    const system = composeJudgeSystemPrompt(definition, null);
    expect(system.startsWith("# Clue-graph case evaluator")).toBe(true);
    expect(system).toContain("Do not re-judge these");
    expect(system).toContain(definition.text);
    expect(system).toContain("Output JSON Schema (authoritative)");
  });

  it.each(CASE_JUDGES)("%s accepts the stored answer on greenhouse and rejects a malformed one", async (id) => {
    const definition = await loadJudge(id);
    const good = ANSWERS[`blueprint.${id}`];
    expect(validateJudgeAnswer(definition, good, greenhouse)).toEqual({ ok: true, data: good });

    const noVerdict = { ...good, verdict: "maybe" };
    expect(validateJudgeAnswer(definition, noVerdict, greenhouse)).toMatchObject({ ok: false, stage: "shape" });

    const badSeverity = { ...good, findings: [{ severity: "fatal", kind: "x", ids: ["toby"], explanation: "no" }] };
    expect(validateJudgeAnswer(definition, badSeverity, greenhouse)).toMatchObject({ ok: false, stage: "shape" });

    // A finding is one object, or a union whose first member holds the kinds that may be major.
    type Finding = { shape: { kind: { options: string[] } } };
    const element = (definition.schema as unknown as { shape: { findings: { element: Finding | { options: Finding[] } } } }).shape.findings.element;
    const firstKind = ("options" in element ? element.options[0] : element).shape.kind.options[0];
    const madeUpId = { ...good, findings: [{ severity: "minor", kind: firstKind, ids: ["no_such_clue"], explanation: "Cites nothing real." }] };
    const answer = validateJudgeAnswer(definition, madeUpId, greenhouse);
    expect(answer).toMatchObject({ ok: false, stage: "ids" });
    expect((answer as { messages: string[] }).messages.join("\n")).toMatch(/no_such_clue/);
  });

  it("never lets the advisory interest question fail a case: an indistinct character is minor, never major", async () => {
    const definition = await loadJudge("cg_character_grounding");
    const good = ANSWERS["blueprint.cg_character_grounding"];
    const indistinct = (severity: string) => ({ ...good, findings: [{ severity, kind: "indistinct", ids: ["toby"], explanation: "Sounds like Mia." }] });
    expect(validateJudgeAnswer(definition, indistinct("minor"), greenhouse)).toMatchObject({ ok: true });
    expect(validateJudgeAnswer(definition, indistinct("major"), greenhouse)).toMatchObject({ ok: false, stage: "shape" });
  });

  it("lets a finding cite the opening", async () => {
    const definition = await loadJudge("cg_step_sense");
    const good = ANSWERS["blueprint.cg_step_sense"];
    const finding = { severity: "minor", kind: "weak_way", ids: ["clue_hale_borrowed_pen", "opening"], explanation: "The opening only hints." };
    expect(validateJudgeAnswer(definition, { ...good, findings: [finding] }, greenhouse)).toMatchObject({ ok: true });
  });

  it.each([
    ["cg_soundness", "conclusions", "conclusion_id"],
    ["cg_character_grounding", "characters", "character_id"],
    ["cg_character_knowledge", "characters", "character_id"],
    ["cg_step_sense", "steps", "clue_id"],
  ])("%s must cover every %s of the case", async (id, list, key) => {
    const definition = await loadJudge(id);
    const good = ANSWERS[`blueprint.${id}`] as Record<string, Array<Record<string, string>>>;
    const missing = good[list][0][key];
    const short = { ...good, [list]: good[list].slice(1) };
    const answer = validateJudgeAnswer(definition, short, greenhouse);
    expect(answer).toMatchObject({ ok: false, stage: "ids" });
    expect((answer as { messages: string[] }).messages.join("\n")).toContain(`"${missing}"`);
  });
});

describe("the case check and the step-sense judge, with no case age", () => {
  const brief = { brief: "A missing crown.", size: dragon.metadata.size ?? "small", difficulty: dragon.metadata.difficulty };

  it("holds a case to its brief's size and difficulty, and passes a case with no age", () => {
    expect(dragon.metadata).not.toHaveProperty("target_age");
    expect(briefIssues(brief, dragon).filter((issue) => issue.startsWith("metadata.target_age"))).toEqual([]);
    expect(briefIssues({ ...brief, difficulty: "hard" }, dragon)).toContain(
      'metadata.difficulty: the brief\'s difficulty is "hard", the case has "easy"',
    );
    expect(briefIssues({ ...brief, targetAge: 8 }, dragon)).toEqual([expect.stringContaining("targetAge")]);
  });

  it("asks step sense about the youngest reader", () => {
    const prompt = fs.readFileSync(path.join(HERE, "../../../evaluation/dimensions/cg-step-sense.md"), "utf8");
    expect(prompt).toContain(`\`player_view.reading_age\`, ${MIN_READING_AGE}`);
    expect(prompt).not.toContain("target_age");
    expect(playerView(dragon).reading_age).toBe(MIN_READING_AGE);
  });
});

describe("the player's view", () => {
  const view = playerView(dragon);
  const step = (id: string) => view.steps.find((s) => s.clue_id === id);

  it("puts every clue in the earliest wave it can be held, from the opening", () => {
    expect(view.waves.flat().sort()).toEqual(Object.keys(dragon.clues).sort());
    expect(view.waves[0]).toEqual(expect.arrayContaining(["pike_roof", "clue_gold_on_steps", "sam_alibi_nina"]));
    expect(view.waves[0]).not.toContain("clue_crown_behind_dragon");
    expect(clueWaves(dragon)).toEqual(view.waves);
    expect(view.reading_age).toBe(MIN_READING_AGE);
  });

  it("makes a step of each gate and hidden spot, leading with what is held before it", () => {
    expect(step("clue_crown_behind_dragon")).toEqual({
      clue_id: "clue_crown_behind_dragon",
      wave: 1,
      way: "hidden_spot",
      from: { location: "art_room", spot: "behind the big paper dragon" },
      leads: [{ id: "clue_pike_saw_bundle", role: "pointer", fact: dragon.clues.clue_pike_saw_bundle.fact }],
    });
    expect(step("nina_admits_practising")?.leads.map((lead) => `${lead.role}:${lead.id}`)).toEqual([
      "show:clue_script_cards",
      "hint:react_nina_cards",
    ]);
    expect(step("leo_confession")?.leads.map((lead) => lead.role)).toEqual(["after", "after"]);
  });

  it("leaves out free clues: first words, answers to questions, tells and visible spots", () => {
    for (const id of ["pike_roof", "clue_pike_saw_bundle", "abara_nina_wish", "react_leo_seat", "clue_gold_on_steps"])
      expect(step(id), id).toBeUndefined();
    expect(view.waves[0]).toEqual(expect.arrayContaining(["clue_pike_saw_bundle", "abara_nina_wish"]));
    expect(step("clue_pike_saw_nina")?.leads).toEqual([expect.objectContaining({ id: "clue_script_cards", role: "show" })]);
  });

  it("counts a tell seen with a held statement as in hand", () => {
    const upset = playerView(greenhouse).steps.find((s) => s.clue_id === "clue_hale_toby_upset");
    expect(upset?.leads.map((lead) => `${lead.role}:${lead.id}`)).toEqual([
      "after:hale_toby_fine",
      "hint:react_hale_gloves",
    ]);
  });
});

describe("the break library", () => {
  const entries = loadBreaks(ROOT);
  const caseIds = fs.readdirSync(path.join(ROOT, "blueprints", "clue-graph")).map((name) => name.replace(/\.json$/, ""));
  const valueAt = (root: unknown, at: readonly (string | number)[]) =>
    at.reduce<unknown>((node, key) => (node as Record<string | number, unknown> | undefined)?.[key], root);

  it("has an entry for every case judge in every case but mock-case", () => {
    const storyCases = fs
      .readdirSync(path.join(ROOT, "blueprints", "clue-graph"))
      .filter((name) => name.endsWith(".json") && name !== "mock-case.json")
      .map((name) => name.replace(/\.json$/, ""));
    expect(storyCases.length).toBeGreaterThan(0);
    for (const caseId of storyCases) {
      const judges = new Set(entries.filter((entry) => entry.case === caseId).map((entry) => entry.judge));
      expect([...judges].sort(), caseId).toEqual([...CASE_JUDGES].sort());
    }
  });

  it("names a fault on every entry, and sets each fault in at least two cases", () => {
    expect(entries.filter((entry) => entry.fault === undefined).map((entry) => entry.id)).toEqual([]);
    for (const fault of FAULT_IDS) {
      const cases = new Set(entries.filter((entry) => entry.fault === fault).map((entry) => entry.case));
      expect(cases.size, `${fault} is set in ${[...cases].join(", ") || "no case"}`).toBeGreaterThanOrEqual(2);
    }
  });

  it.each(entries.map((entry) => [entry.id, entry] as const))("%s applies to its case, and its copy is a valid case changed only at its breaks", (_id, entry) => {
    expect(caseIds, "an entry is never named like a case").not.toContain(entry.id);
    expect(CASE_JUDGES).toContain(entry.judge);
    const original = readCase(ROOT, entry.case) as ClueGraphCase;
    expect(original.metadata.id).toBe(entry.case);
    expect(staleChanges(entry, original)).toEqual([]);
    const copy = brokenCopy(entry, original) as ClueGraphCase;
    expect(() => validateClueGraph(copy)).not.toThrow();
    expect(copy.metadata).toEqual(original.metadata);
    const restored = structuredClone(copy) as unknown;
    for (const change of entry.changes) {
      expect(valueAt(copy, change.at), change.at.join(".")).toEqual(change.value);
      expect(change.value, change.at.join(".")).not.toEqual(change.was);
      (valueAt(restored, change.at.slice(0, -1)) as Record<string | number, unknown>)[change.at[change.at.length - 1]] = change.was;
    }
    expect(restored).toEqual(original);
    const ids = new Set([
      ...Object.keys(copy.clues),
      ...Object.keys(copy.conclusions),
      ...Object.keys(copy.characters),
      ...Object.keys(copy.locations),
      ...timelineIds(copy),
      "opening",
    ]);
    for (const id of entry.cites) expect(ids.has(id), `cites ${id}`).toBe(true);
  });

  it("names the entry and the path when its case has moved on", () => {
    const entry = entries.find((candidate) => candidate.id === "midnight-train-undated-cafe")!;
    const moved = structuredClone(readCase(ROOT, entry.case)) as ClueGraphCase;
    moved.clues.ev_cafe_tin.fact = "The biscuit tin is gone.";
    expect(() => brokenCopy(entry, moved)).toThrow("midnight-train-undated-cafe: midnight-train no longer holds the entry's `was` at clues.ev_cafe_tin");
    delete (moved.clues as Record<string, unknown>).jack_admits;
    expect(staleChanges(entry, moved)).toContain("midnight-train-undated-cafe: midnight-train has nothing at clues.jack_admits.reached.gate.use");
  });

  it("counts as caught only a major finding that names one of the entry's cites", () => {
    const entry = entries.find((candidate) => candidate.id === "midnight-train-undated-cafe")!;
    expect(catches(entry, [{ severity: "major", ids: ["jack_admits"] }])).toBe(true);
    expect(catches(entry, [{ severity: "minor", ids: ["jack_admits"] }])).toBe(false);
    expect(catches(entry, [{ severity: "major", ids: ["oscar_confession"] }])).toBe(false);
    expect(catches(entry, [])).toBe(false);
  });
});

describe("judge blueprint on a clue-graph case", () => {
  let dir = "";
  const out: string[] = [];
  const err: string[] = [];

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "mystery-eval-clue-graph-"));
    out.length = 0;
    err.length = 0;
    fs.copyFileSync(path.join(ROOT, "blueprints", "clue-graph", "dragon-crown.json"), path.join(dir, "dragon-crown.json"));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  const run = (argv: string[]) =>
    runEval(argv, { root: ROOT, out: (t) => out.push(t), err: (t) => err.push(t), env: {} }, COMMANDS);
  const caseArgv = (...extra: string[]) => ["judge", "blueprint", path.join(dir, "dragon-crown.json"), "--output-root", path.join(dir, "out"), ...extra];

  it("needs no brief, and runs the case check with the judges left out", async () => {
    expect(await run(caseArgv("--no-judges", "--quiet"))).toBe(0);
    const [resultFile] = fs.globSync("**/result.json", { cwd: path.join(dir, "out") });
    const result = await readResult(path.join(dir, "out", resultFile));
    expect(result.verdicts.map((v) => `${v.id}:${v.status}`)).toEqual([
      "clue_graph_valid:pass",
      ...CASE_JUDGES.map((id) => `${id}:skipped`),
    ]);
  });

  it("sends each judge the case, and the step judge the player's view", async () => {
    const answersFile = path.join(dir, "answers.json");
    const capture = path.join(dir, "captured");
    const answer = { conclusions: [], characters: [], steps: [], findings: [], verdict: "pass", reasoning: "ok" };
    fs.writeFileSync(answersFile, JSON.stringify(Object.fromEntries(CASE_JUDGES.map((id) => [`blueprint.${id}`, answer]))));
    const config = path.join(dir, "config.json");
    fs.writeFileSync(
      config,
      JSON.stringify({
        "blueprint-judge": {
          cmd: process.execPath,
          args: [STUB, capture, answersFile, "blueprint.{id}", "{{system_prompt_file}}", "{{user_message_file}}"],
          extract_path: "result",
          timeout_ms: 60_000,
          retries: 0,
        },
      }),
    );
    // The stub answers in no schema's shape, so each judge errors; only what it was sent is read here.
    expect(await run(caseArgv("--config", config, "--quiet"))).toBe(2);
    for (const id of CASE_JUDGES) {
      const message = JSON.parse(fs.readFileSync(path.join(capture, `blueprint.${id}.user.txt`), "utf8"));
      const extra = id === "cg_step_sense" ? ["player_view"] : id === "cg_soundness" ? ["routes"] : [];
      expect(Object.keys(message), id).toEqual(["dimension_id", "context", "case", ...extra]);
      expect(message.case).toEqual(dragon);
    }
    const sent = JSON.parse(fs.readFileSync(path.join(capture, "blueprint.cg_step_sense.user.txt"), "utf8"));
    expect(sent.player_view).toEqual(playerView(dragon));
  });

  it("refuses a brief, and a judge a case does not have", async () => {
    await expect(run(caseArgv("--brief", path.join(dir, "brief.json")))).resolves.toBe(1);
    expect(err.join("\n")).toContain("--brief");
    err.length = 0;
    await expect(run(caseArgv("--judges", "solve_depth"))).resolves.toBe(1);
    expect(err.join("\n")).toMatch(/--judges needs judge ids from: cg_soundness/);
  });

  it("fails a file that is not a clue-graph case by naming what it lacks, and judges none of it", async () => {
    fs.writeFileSync(path.join(dir, "dragon-crown.json"), JSON.stringify({ id: "old", world: {} }));
    expect(await run(caseArgv("--quiet"))).toBe(2);
    const [resultFile] = fs.globSync("**/result.json", { cwd: path.join(dir, "out") });
    const result = await readResult(path.join(dir, "out", resultFile));
    expect(result.verdicts[0]).toMatchObject({ id: "clue_graph_valid", status: "fail" });
    expect(result.verdicts.slice(1).map((v) => v.status)).toEqual(["error", "error", "error", "error", "error", "error"]);
    expect(result.verdicts[1].reason).toMatch(/Case failed schema validation/);
  });

  it("validates a case with no model, and fails one that is not valid", async () => {
    expect(await run(["validate", path.join(dir, "dragon-crown.json"), "--output-root", path.join(dir, "out")])).toBe(0);
    fs.writeFileSync(path.join(dir, "dragon-crown.json"), JSON.stringify({ format: "clue-graph/5" }));
    expect(await run(["validate", path.join(dir, "dragon-crown.json"), "--output-root", path.join(dir, "out2")])).toBe(2);
  });
});

describe("judge breaks", () => {
  let dir = "";
  const out: string[] = [];
  const err: string[] = [];

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "mystery-eval-breaks-"));
    out.length = 0;
    err.length = 0;
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  const run = (argv: string[]) => runEval(argv, { root: ROOT, out: (t) => out.push(t), err: (t) => err.push(t), env: {} }, COMMANDS);
  const runAt = (root: string, argv: string[]) => runEval(argv, { root, out: (t) => out.push(t), err: (t) => err.push(t), env: {} }, COMMANDS);

  /**
   * A root holding midnight-train and the cafe entry, with the entry's
   * `known_miss` as given: the real library's own known_miss, set by its
   * measured catch rate, never decides these tests.
   */
  function libraryRoot(knownMiss: string | null): string {
    const root = path.join(dir, "root");
    fs.mkdirSync(path.join(root, "blueprints", "clue-graph"), { recursive: true });
    fs.mkdirSync(path.join(root, BREAKS_DIR), { recursive: true });
    fs.copyFileSync(path.join(ROOT, "blueprints", "clue-graph", "midnight-train.json"), path.join(root, "blueprints", "clue-graph", "midnight-train.json"));
    const entry = loadBreaks(ROOT).find((candidate) => candidate.id === "midnight-train-undated-cafe")!;
    fs.writeFileSync(path.join(root, BREAKS_DIR, `${entry.id}.json`), JSON.stringify({ ...entry, known_miss: knownMiss ?? undefined }));
    return root;
  }

  /** A config whose judge answers every call with `answer`. */
  function answering(answer: Record<string, unknown>): string {
    const answersFile = path.join(dir, "answers.json");
    fs.writeFileSync(answersFile, JSON.stringify({ "blueprint.cg_truth_agreement": answer }));
    const config = path.join(dir, "config.json");
    fs.writeFileSync(
      config,
      JSON.stringify({
        "blueprint-judge": {
          cmd: process.execPath,
          args: [STUB, "-", answersFile, "blueprint.{id}", "{{system_prompt_file}}", "{{user_message_file}}"],
          extract_path: "result",
          timeout_ms: 60_000,
          retries: 0,
        },
      }),
    );
    return config;
  }
  const cafe = (config: string) => [
    "judge", "breaks", "--entries", "midnight-train-undated-cafe", "--config", config, "--output-root", path.join(dir, "out"), "--quiet",
  ];
  async function results() {
    const files = fs.globSync("**/result.json", { cwd: path.join(dir, "out") }).sort();
    return Promise.all(files.map((file) => readResult(path.join(dir, "out", file))));
  }

  it("counts a major finding naming a cited id as caught, and the same finding on the clean case as a false alarm", async () => {
    const config = answering({
      findings: [{ severity: "major", kind: "retraction_does_not_contradict", ids: ["jack_admits", "ev_cafe_tin"], explanation: "Nothing dates the crumbs." }],
      verdict: "fail",
      reasoning: "fails",
    });
    expect(await runAt(libraryRoot(null), cafe(config))).toBe(2);
    expect(out).toContain("[eval] caught 1 of 1: midnight-train-undated-cafe (cg_truth_agreement)");
    expect(out.some((line) => line.startsWith("[eval] FALSE ALARM, clean 0 of 1: midnight-train (cg_truth_agreement)"))).toBe(true);
    expect(out).toContain("[eval] breaks: 1/1 caught; controls: 0/1 clean");
    const all = await results();
    const broken = all.find((result) => result.subject.id === "midnight-train-undated-cafe")!;
    const control = all.find((result) => result.subject.id === "midnight-train")!;
    expect(broken.summary.passed).toBe(true);
    expect(broken.verdicts.find((v) => v.id === "cg_truth_agreement")).toMatchObject({
      status: "fail",
      expected: { status: "fail", met: true },
    });
    expect(control.summary.passed).toBe(false);
  });

  it("counts a pass, or a fail naming none of the cites, as missed", async () => {
    expect(await runAt(libraryRoot(null), cafe(answering({ findings: [], verdict: "pass", reasoning: "fine" })))).toBe(2);
    expect(out).toContain("[eval] MISSED, caught 0 of 1: midnight-train-undated-cafe (cg_truth_agreement): the judge passed the broken copy");
    expect(out).toContain("[eval] clean 1 of 1: midnight-train (cg_truth_agreement)");
    out.length = 0;
    fs.rmSync(path.join(dir, "out"), { recursive: true, force: true });
    const elsewhere = answering({
      findings: [{ severity: "major", kind: "retraction_does_not_contradict", ids: ["oscar_confession"], explanation: "Something else." }],
      verdict: "fail",
      reasoning: "fails",
    });
    expect(await runAt(libraryRoot(null), cafe(elsewhere))).toBe(2);
    expect(out.some((line) => line.startsWith("[eval] MISSED, caught 0 of 1: midnight-train-undated-cafe (cg_truth_agreement): the judge failed it, but no major finding names"))).toBe(true);
  });

  describe("with --samples", () => {
    const CAUGHT = {
      findings: [{ severity: "major", kind: "retraction_does_not_contradict", ids: ["jack_admits"], explanation: "Nothing dates the crumbs." }],
      verdict: "fail",
      reasoning: "fails",
    };
    const CLEAN = { findings: [], verdict: "pass", reasoning: "fine" };
    const LIMIT = "limit";

    /** A config whose judge answers its calls in turn from `answers` (`LIMIT` hits the usage limit); run one at a time, the calls go entry samples first, then the clean case's. */
    function sequence(answers: readonly unknown[]): string {
      const script = path.join(dir, "sequence-stub.mjs");
      fs.writeFileSync(
        script,
        [
          'import fs from "node:fs";',
          "const [counter, answersFile] = process.argv.slice(2);",
          'const n = fs.existsSync(counter) ? Number(fs.readFileSync(counter, "utf8")) : 0;',
          'fs.writeFileSync(counter, String(n + 1));',
          'const answer = JSON.parse(fs.readFileSync(answersFile, "utf8"))[n];',
          'if (answer === "limit") { process.stderr.write("You\u2019ve hit your 5-hour limit \u00b7 resets 3pm\\n"); process.exit(1); }',
          'process.stdout.write(JSON.stringify({ result: JSON.stringify(answer) }));',
        ].join("\n"),
      );
      fs.writeFileSync(path.join(dir, "sequence.json"), JSON.stringify(answers));
      const config = path.join(dir, "sequence-config.json");
      fs.writeFileSync(
        config,
        JSON.stringify({
          "blueprint-judge": {
            cmd: process.execPath,
            args: [script, path.join(dir, "calls.txt"), path.join(dir, "sequence.json")],
            extract_path: "result",
            timeout_ms: 60_000,
            retries: 0,
          },
        }),
      );
      return config;
    }
    const calls = () => Number(fs.readFileSync(path.join(dir, "calls.txt"), "utf8"));
    const samples = (config: string, n: string, root = libraryRoot(null)) => runAt(root, [...cafe(config), "--samples", n]);

    it("judges each subject n times, prints each entry's catch rate and the false-alarm table, and records samples", async () => {
      const config = sequence([CAUGHT, CAUGHT, CAUGHT, CLEAN, CLEAN, CLEAN]);
      expect(await samples(config, "3")).toBe(0);
      expect(calls()).toBe(6);
      expect(out).toContain("[eval] caught 3 of 3: midnight-train-undated-cafe (cg_truth_agreement)");
      expect(out).toContain("[eval] false alarms: each clean case, judged as often as its entries");
      expect(out).toContain("[eval] clean 3 of 3: midnight-train (cg_truth_agreement)");
      expect(out).toContain("[eval] breaks: 1/1 caught; controls: 1/1 clean");
      expect((await results()).map((result) => result.subject.id).sort()).toEqual([
        "midnight-train#1", "midnight-train#2", "midnight-train#3",
        "midnight-train-undated-cafe#1", "midnight-train-undated-cafe#2", "midnight-train-undated-cafe#3",
      ]);
      const [runFile] = fs.globSync("**/run.json", { cwd: path.join(dir, "out") });
      expect(readRunIndex(path.dirname(path.join(dir, "out", runFile))).run.attributes?.samples).toBe(3);
    });

    it("records samples 1 by default, and keeps a subject's id as it was", async () => {
      expect(await runAt(libraryRoot(null), cafe(sequence([CAUGHT, CLEAN])))).toBe(0);
      const [runFile] = fs.globSync("**/run.json", { cwd: path.join(dir, "out") });
      expect(readRunIndex(path.dirname(path.join(dir, "out", runFile))).run.attributes?.samples).toBe(1);
      expect((await results()).map((result) => result.subject.id).sort()).toEqual(["midnight-train", "midnight-train-undated-cafe"]);
    });

    it("fails an entry caught 2 of 3", async () => {
      expect(await samples(sequence([CAUGHT, CLEAN, CAUGHT, CLEAN, CLEAN, CLEAN]), "3")).toBe(2);
      expect(out).toContain("[eval] MISSED, caught 2 of 3: midnight-train-undated-cafe (cg_truth_agreement): the judge passed the broken copy");
      expect(out).toContain("[eval] breaks: 0/1 caught; controls: 1/1 clean");
    });

    it("fails a control that raises a false alarm in 1 of 3", async () => {
      expect(await samples(sequence([CAUGHT, CAUGHT, CAUGHT, CLEAN, CAUGHT, CLEAN]), "3")).toBe(2);
      expect(out.some((line) => line.startsWith("[eval] FALSE ALARM, clean 2 of 3: midnight-train (cg_truth_agreement)"))).toBe(true);
      expect(out).toContain("[eval] breaks: 1/1 caught; controls: 0/1 clean");
    });

    it("exits 1 when a sample's run breaks", async () => {
      expect(await samples(sequence([CAUGHT, LIMIT, CAUGHT, CLEAN, CLEAN, CLEAN]), "3")).toBe(1);
      expect(out.some((line) => line.startsWith("[eval] BROKE midnight-train-undated-cafe (cg_truth_agreement): 1 of 3 runs broke"))).toBe(true);
    });

    it("leaves a known miss out of the exit code, and says when it is now caught", async () => {
      const root = libraryRoot("the judge reads the tin as evidence of any night");
      expect(await samples(sequence([CLEAN, CLEAN, CLEAN, CLEAN, CLEAN, CLEAN]), "3", root)).toBe(0);
      expect(out).toContain("[eval] known miss, caught 0 of 3: midnight-train-undated-cafe (cg_truth_agreement): the judge reads the tin as evidence of any night");
      expect(out).toContain("[eval] breaks: 0/0 caught (1 known miss not counted); controls: 1/1 clean");
      const verdict = (await results()).find((result) => result.subject.id === "midnight-train-undated-cafe#1")!.verdicts.find((v) => v.id === "cg_truth_agreement");
      expect(verdict).toMatchObject({ status: "pass", expected: { met: true } });

      out.length = 0;
      fs.rmSync(path.join(dir, "calls.txt"));
      fs.rmSync(path.join(dir, "out"), { recursive: true, force: true });
      expect(await samples(sequence([CAUGHT, CAUGHT, CAUGHT, CLEAN, CLEAN, CLEAN]), "3", root)).toBe(0);
      expect(out).toContain("[eval] known miss, caught 3 of 3: midnight-train-undated-cafe (cg_truth_agreement): now caught: remove known_miss");

      out.length = 0;
      fs.rmSync(path.join(dir, "calls.txt"));
      fs.rmSync(path.join(dir, "out"), { recursive: true, force: true });
      expect(await samples(sequence([CAUGHT, CLEAN, CAUGHT, CLEAN, CLEAN, CLEAN]), "3", root)).toBe(0);
      expect(out).toContain("[eval] known miss, caught 2 of 3: midnight-train-undated-cafe (cg_truth_agreement): the judge reads the tin as evidence of any night");
    });

    it.each(["0", "x", "1.5"])("refuses --samples %s as a usage error", async (value) => {
      expect(await samples(answering(CLEAN), value)).toBe(1);
      expect(err.join("\n")).toContain(`--samples needs a positive whole number, got "${value}"`);
    });
  });

  describe("the library loader", () => {
    const write = (folder: string, name: string, value: unknown) => {
      fs.mkdirSync(path.join(dir, folder), { recursive: true });
      fs.writeFileSync(path.join(dir, folder, name), JSON.stringify(value));
    };

    it("names the file of an entry with a fault it does not know", () => {
      const entry = loadBreaks(ROOT)[0];
      write(BREAKS_DIR, `${entry.id}.json`, { ...entry, fault: "sloppy-work" });
      expect(() => loadBreaks(dir)).toThrow(path.join(BREAKS_DIR, `${entry.id}.json`));
      write(BREAKS_DIR, `${entry.id}.json`, { ...entry, fault: "undated-evidence", known_miss: "why" });
      expect(loadBreaks(dir)).toEqual([{ ...entry, fault: "undated-evidence", known_miss: "why" }]);
    });

    it("loads another library from its own folder and schema", () => {
      const schema = z.object({ id: z.string(), note: z.string() }).strict();
      write("other-library", "b-entry.json", { id: "b-entry", note: "second" });
      write("other-library", "a-entry.json", { id: "a-entry", note: "first" });
      expect(loadLibrary(dir, { dir: "other-library", schema })).toEqual([
        { id: "a-entry", note: "first" },
        { id: "b-entry", note: "second" },
      ]);
      write("other-library", "c-entry.json", { id: "c-entry" });
      expect(() => loadLibrary(dir, { dir: "other-library", schema })).toThrow(path.join("other-library", "c-entry.json"));
      expect(() => BreakEntrySchema.parse({})).toThrow();
    });
  });

  it("refuses an unknown entry or judge", async () => {
    await expect(run(["judge", "breaks", "--entries", "lighthouse", "--output-root", path.join(dir, "out")])).resolves.toBe(1);
    expect(err.join("\n")).toMatch(/--entries needs entry ids/);
    err.length = 0;
    await expect(run(["judge", "breaks", "--judges", "solve_depth", "--output-root", path.join(dir, "out")])).resolves.toBe(1);
    expect(err.join("\n")).toMatch(/--judges needs judge ids from: cg_soundness/);
  });
});
