// The routes the soundness judge (`cg_soundness`) is sent, the id checks on
// its answer about them, and the confirmation of each clue it says a route
// could drop by the game's own accusation judge (`evaluation/blueprint/
// skippable.ts`). Every model is a stub; no model is called.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { validateClueGraph } from "../../../packages/shared/src/clue-graph-validator.ts";
import { ClueGraphCaseSchema, type ClueGraphCase } from "../../../packages/shared/src/clue-graph-schema.ts";
import { judgeTotals } from "../../../evaluation/blueprint/breaks-command.ts";
import { judgeRoutes, routeIds } from "../../../evaluation/blueprint/routes.ts";
import { confirmSkippable } from "../../../evaluation/blueprint/skippable.ts";
import { COMMANDS } from "../../../evaluation/commands.ts";
import type { ResolvedBinding } from "../../../evaluation/core/config.ts";
import { runEval } from "../../../evaluation/core/dispatch.ts";
import { loadJudge } from "../../../evaluation/core/judge-loader.ts";
import { validateJudgeAnswer } from "../../../evaluation/core/judge-output.ts";
import { judgeHash } from "../../../evaluation/core/judge-version.ts";
import { judgesFor, REGISTRY, type JudgeEntry } from "../../../evaluation/core/registry.ts";
import { readResult, type ModelCall, type Result, type Verdict } from "../../../evaluation/core/result.ts";

const ROOT = process.cwd();
const MOCK_FILE = path.join(ROOT, "blueprints", "clue-graph", "mock-case.json");
const mockRaw = JSON.parse(fs.readFileSync(MOCK_FILE, "utf8"));
const mock = validateClueGraph(mockRaw);

/** A soundness answer on the mock case that covers its conclusions and routes, flagging `skippable` by route. */
function soundness(skippable: Record<string, string[]> = {}, findings: unknown[] = []) {
  const major = findings.some((finding) => (finding as { severity: string }).severity === "major");
  return {
    conclusions: Object.keys(mock.conclusions).map((conclusion_id) => ({ conclusion_id, follows: "yes", note: "Follows." })),
    routes: ["r1", "r2", "r3"].map((route) => ({ route, skippable: skippable[route] ?? [], decisive_right: true, note: "Fine." })),
    findings,
    verdict: major ? "fail" : "pass",
    reasoning: "Judged.",
  };
}

const SKIPS_SHEET = {
  severity: "major",
  kind: "skippable",
  ids: ["culprit_alice", "clue_score_sheet"],
  explanation: "The jar alone shows it.",
};

describe("the routes the soundness judge is sent", () => {
  it("lists every route to the culprit in order, with its confession and decisive facts", () => {
    expect(judgeRoutes(mock)).toEqual([
      { route: "r1", clues: ["alice_confession"], confession: true, decisive: ["alice_confession"] },
      { route: "r2", clues: ["clue_jar", "clue_score_sheet"], confession: false, decisive: ["clue_jar"] },
      { route: "r3", clues: ["clue_apron", "clue_crumbs"], confession: false, decisive: ["clue_apron"] },
    ]);
  });

  it("names a decisive conclusion a route's clues meet", () => {
    const graph = structuredClone(mock);
    graph.conclusions.bob_cleared.decisive = true;
    expect(judgeRoutes(graph)[1].decisive).toEqual(["clue_jar", "bob_cleared"]);
  });

  it("gives no route ids for a file that is not a case", () => {
    expect([...routeIds(mockRaw)]).toEqual(["r1", "r2", "r3"]);
    expect(routeIds({ format: "clue-graph/5" }).size).toBe(0);
  });

  it("is sent to the soundness judge alone", () => {
    expect(judgesFor("blueprint").filter((entry) => entry.routes).map((entry) => entry.id)).toEqual(["cg_soundness"]);
  });
});

describe("the soundness answer's route ids", () => {
  it("accepts every route once, and rejects an unknown route, a missing one and an unknown clue", async () => {
    const definition = await loadJudge("cg_soundness");
    expect(validateJudgeAnswer(definition, soundness({ r2: ["clue_score_sheet"] }), mockRaw)).toMatchObject({ ok: true });

    const unknown = soundness();
    unknown.routes[2].route = "r9";
    const messages = (answer: unknown) => (validateJudgeAnswer(definition, answer, mockRaw) as { messages: string[] }).messages.join("\n");
    expect(messages(unknown)).toMatch(/routes\[2\]\.route "r9" is not a route id from routes/);
    expect(messages(unknown)).toMatch(/routes\[\]\.route is missing an entry for route id from routes "r3"/);

    const missing = soundness();
    missing.routes = missing.routes.slice(0, 2);
    expect(messages(missing)).toMatch(/missing an entry for route id from routes "r3"/);

    expect(messages(soundness({ r2: ["no_such_clue"] }))).toMatch(/routes\[1\]\.skippable\[0\] "no_such_clue" is not a case clue id/);
  });
});

/**
 * A stub binding: a dimension's message is answered from `answers` by its id,
 * and an accusation judge's message by `answers.accuse` (`proven`,
 * `not_proven`, or `fail` to exit 1), citing every held clue. Each message is
 * kept in `captured/`, an accusation's by its game id.
 */
function stubScript(dir: string): string {
  const script = path.join(dir, "stub.mjs");
  fs.writeFileSync(
    script,
    [
      'import fs from "node:fs";',
      'import path from "node:path";',
      "const [capture, answersFile, , userFile] = process.argv.slice(2);",
      'const user = JSON.parse(fs.readFileSync(userFile, "utf8"));',
      'const answers = JSON.parse(fs.readFileSync(answersFile, "utf8"));',
      "fs.mkdirSync(capture, { recursive: true });",
      "const reply = (answer) => process.stdout.write(JSON.stringify({ result: JSON.stringify(answer) }));",
      "if (user.dimension_id) {",
      '  fs.writeFileSync(path.join(capture, `${user.dimension_id}.json`), JSON.stringify(user));',
      "  reply(answers[user.dimension_id]);",
      "} else {",
      '  fs.writeFileSync(path.join(capture, `accuse-${user.context.game_id}.json`), JSON.stringify(user));',
      "  const ruling = answers.accuse;",
      '  if (ruling === "fail") { process.stderr.write("the stub fails\\n"); process.exit(1); }',
      "  const judge = user.context.graph_judge_context;",
      "  reply({",
      "    accused_character_id: judge.case.culprit,",
      "    cited_clue_ids: judge.notebook.map((entry) => entry.id),",
      '    move: "rule",',
      "    ruling,",
      '    hole: ruling === "not_proven" ? "Nothing shows it was her." : null,',
      '    narration: "The judge rules.",',
      "  });",
      "}",
    ].join("\n"),
  );
  return script;
}

describe("confirming skippable clues with the accusation judge", () => {
  let dir = "";
  const out: string[] = [];
  const err: string[] = [];

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "mystery-eval-skippable-"));
    out.length = 0;
    err.length = 0;
    fs.copyFileSync(MOCK_FILE, path.join(dir, "mock-case.json"));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  const captured = () => path.join(dir, "captured");
  const accusations = () =>
    fs.existsSync(captured())
      ? fs.readdirSync(captured()).filter((name) => name.startsWith("accuse-")).sort()
      : [];
  const accusation = (name: string) => JSON.parse(fs.readFileSync(path.join(captured(), name), "utf8"));

  function config(answers: Record<string, unknown>): string {
    const answersFile = path.join(dir, "answers.json");
    fs.writeFileSync(answersFile, JSON.stringify(answers));
    const file = path.join(dir, "config.json");
    fs.writeFileSync(
      file,
      JSON.stringify({
        "blueprint-judge": {
          cmd: process.execPath,
          args: [stubScript(dir), captured(), answersFile, "{{system_prompt_file}}", "{{user_message_file}}"],
          extract_path: "result",
          timeout_ms: 60_000,
          retries: 0,
        },
      }),
    );
    return file;
  }

  /** Judges the mock case with `judges` on the stub, and returns the soundness verdict and the exit code. */
  async function judge(answers: Record<string, unknown>, judges = "cg_soundness"): Promise<{ code: number; verdict: Verdict }> {
    const argv = ["judge", "blueprint", path.join(dir, "mock-case.json"), "--output-root", path.join(dir, "out"), "--judges", judges, "--quiet", "--config", config(answers)];
    const code = await runEval(argv, { root: ROOT, out: (t) => out.push(t), err: (t) => err.push(t), env: {} }, COMMANDS);
    const [resultFile] = fs.globSync("**/result.json", { cwd: path.join(dir, "out") });
    const result = await readResult(path.join(dir, "out", resultFile));
    return { code, verdict: result.verdicts.find((v) => v.id === "cg_soundness")! };
  }

  it("sends the routes to the soundness judge and to no other judge", async () => {
    await judge({ cg_soundness: soundness(), cg_truth_agreement: soundness() }, "cg_soundness,cg_truth_agreement");
    const sent = (id: string) => JSON.parse(fs.readFileSync(path.join(captured(), `${id}.json`), "utf8"));
    expect(Object.keys(sent("cg_soundness"))).toEqual(["dimension_id", "context", "case", "routes"]);
    expect(sent("cg_soundness").routes).toEqual(judgeRoutes(mock));
    expect(Object.keys(sent("cg_truth_agreement"))).toEqual(["dimension_id", "context", "case"]);
  });

  it("asks nothing more when no clue is flagged", async () => {
    const { verdict } = await judge({ cg_soundness: soundness() });
    expect(verdict.status).toBe("pass");
    expect(accusations()).toEqual([]);
    expect(verdict.calls).toBeUndefined();
    expect((verdict.details as { skippable_checks: unknown[] }).skippable_checks).toEqual([]);
  });

  it("asks once per flagged route and clue, at the turn cap, holding the route's other clues; proven keeps the finding major", async () => {
    const answer = soundness({ r2: ["clue_score_sheet", "clue_score_sheet"], r3: ["clue_crumbs"] }, [SKIPS_SHEET]);
    const { code, verdict } = await judge({ cg_soundness: answer, accuse: "proven" });
    expect(code).toBe(2);
    expect(accusations()).toEqual(["accuse-cg_soundness-r2-without-clue_score_sheet.json", "accuse-cg_soundness-r3-without-clue_crumbs.json"]);

    const { prompt, context } = accusation("accuse-cg_soundness-r2-without-clue_score_sheet.json");
    expect(prompt).toContain("That is my case: it was Alice.");
    const sent = context.graph_judge_context;
    expect(sent.notebook.map((entry: { id: string }) => entry.id)).toEqual(["clue_jar"]);
    expect(sent.must_rule).toBe(true);
    expect(sent.so_far).toMatchObject({ accused: "char-alice", cited: ["clue_jar"] });
    expect(sent.cleared).toEqual([]);
    expect(context.conversation_history.map((row: { event_type: string }) => row.event_type)).toEqual([
      "accuse_start", "accuse_failed", "accuse_failed", "accuse_failed", "accuse_failed", "accuse_failed",
    ]);
    expect(context.conversation_history[2].payload.player_reasoning).toBe(mock.clues.clue_jar.fact);
    expect(accusation("accuse-cg_soundness-r3-without-clue_crumbs.json").context.graph_judge_context.notebook.map((entry: { id: string }) => entry.id)).toEqual(["clue_apron"]);

    expect(verdict.status).toBe("fail");
    expect(verdict.findings).toEqual([SKIPS_SHEET]);
    expect((verdict.details as { skippable_checks: unknown }).skippable_checks).toEqual([
      { route: "r2", clue: "clue_score_sheet", ruling: "proven", hole: null },
      { route: "r3", clue: "clue_crumbs", ruling: "proven", hole: null },
    ]);
    expect(verdict.call).toBeDefined();
    expect(verdict.calls).toHaveLength(2);
    expect(fs.globSync("**/judge-cg_soundness-accuse-r2-clue_score_sheet.attempt-1.stdout.log", { cwd: path.join(dir, "out") })).toHaveLength(1);
  });

  it("makes the finding minor, and passes, when the accusation judge rules not proven", async () => {
    const { code, verdict } = await judge({ cg_soundness: soundness({ r2: ["clue_score_sheet"] }, [SKIPS_SHEET]), accuse: "not_proven" });
    expect(code).toBe(0);
    expect(verdict.status).toBe("pass");
    const [finding] = verdict.findings as Array<{ severity: string; explanation: string }>;
    expect(finding.severity).toBe("minor");
    expect(finding.explanation).toMatch(/^The jar alone shows it\. \(Minor: the game's accusation judge did not rule/);
    expect((verdict.details as { skippable_checks: unknown }).skippable_checks).toEqual([
      { route: "r2", clue: "clue_score_sheet", ruling: "not_proven", hole: "Nothing shows it was her." },
    ]);
    expect((verdict.answer as { findings: unknown[] }).findings).toEqual([SKIPS_SHEET]);
  });

  it("rules not proven, asking no one, when the route holds nothing else", async () => {
    const { verdict } = await judge({ cg_soundness: soundness({ r1: ["alice_confession"] }, [{ ...SKIPS_SHEET, ids: ["alice_confession"] }]) });
    expect(accusations()).toEqual([]);
    expect(verdict.status).toBe("pass");
    expect((verdict.details as { skippable_checks: Array<{ ruling: string }> }).skippable_checks[0].ruling).toBe("not_proven");
  });

  it("errors the verdict, keeping every call, when a confirmation fails", async () => {
    const { code, verdict } = await judge({ cg_soundness: soundness({ r2: ["clue_score_sheet"] }, [SKIPS_SHEET]), accuse: "fail" });
    expect(code).toBe(2);
    expect(verdict.status).toBe("error");
    expect(verdict.reason).toMatch(/^the accusation judge on r2 without clue_score_sheet failed: binding "blueprint-judge" failed after 1 attempt/);
    expect(verdict.call).toBeDefined();
    expect(verdict.calls).toHaveLength(1);
  });
});

describe("a confirmation that needs clues the route does not name", () => {
  let dir = "";
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "mystery-eval-skippable-"));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("holds exactly the route's other clues: a gated statement and a tell, without their gate or statement", async () => {
    // A route to the culprit through Alice's taking back and the flour on her hands.
    const graph: ClueGraphCase = ClueGraphCaseSchema.parse({
      ...mockRaw,
      conclusions: {
        ...mockRaw.conclusions,
        culprit_alice: { ...mockRaw.conclusions.culprit_alice, rule: { all: ["alice_takes_back", "alice_flour", "clue_jar"] } },
      },
    });
    const answersFile = path.join(dir, "answers.json");
    fs.writeFileSync(answersFile, JSON.stringify({ accuse: "proven" }));
    const binding: ResolvedBinding = {
      name: "blueprint-judge",
      command: process.execPath,
      cmd: process.execPath,
      args: [stubScript(dir), path.join(dir, "captured"), answersFile, "{{system_prompt_file}}", "{{user_message_file}}"],
      extract_path: "result",
      model: null,
      timeout_ms: 60_000,
      retries: 0,
    };
    const answer = { routes: [{ route: "r1", skippable: ["clue_jar"], decisive_right: true, note: "" }], findings: [] };
    const confirmed = await confirmSkippable({ id: "cg_soundness", graph, answer, binding, logDir: path.join(dir, "logs") });
    expect(confirmed.error).toBeNull();
    expect(confirmed.checks).toEqual([{ route: "r1", clue: "clue_jar", ruling: "proven", hole: null }]);
    const [file] = fs.readdirSync(path.join(dir, "captured"));
    const sent = JSON.parse(fs.readFileSync(path.join(dir, "captured", file), "utf8")).context.graph_judge_context;
    expect(sent.notebook.map((entry: { id: string; taken_back: boolean }) => [entry.id, entry.taken_back])).toEqual([
      ["alice_takes_back", false],
      ["alice_flour", false],
    ]);
  });
});

describe("the calls a soundness verdict rests on", () => {
  const call = (duration_ms: number, cost_usd: number): ModelCall => ({
    binding: "blueprint-judge",
    model: null,
    prompt_sha256: "0".repeat(64),
    duration_ms,
    cost_usd,
    tokens: null,
    attempts: [{ attempt: 1, outcome: "ok", duration_ms, cost_usd, tokens: null }],
  });

  it("are counted under the judge in judge breaks' totals", () => {
    const verdict: Verdict = { id: "cg_soundness", tier: "judge", status: "pass", call: call(100, 1), calls: [call(10, 0.5), call(20, 0.25)] };
    const result = { verdicts: [verdict] } as unknown as Result;
    expect(judgeTotals([result])).toEqual([{ judge: "cg_soundness", calls: 3, durationMs: 130, costUsd: 1.75, costed: 3 }]);
  });
});

describe("the blueprint judge wrapper", () => {
  let dir = "";
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "mystery-eval-skippable-wrapper-"));
    fs.mkdirSync(path.join(dir, "bin"));
    // A stand-in claude: it records its arguments, writes a verdict as the agent does and prints an envelope.
    fs.writeFileSync(
      path.join(dir, "bin", "claude"),
      [
        "#!/usr/bin/env bash",
        `node -e 'require("fs").writeFileSync(process.argv[1], JSON.stringify(process.argv.slice(2)))' "${path.join(dir, "args.json")}" "$@"`,
        `printf '%s' '{"verdict":"pass"}' > verdict.json`,
        `printf '%s' '{"result":"{}"}'`,
      ].join("\n"),
      { mode: 0o755 },
    );
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  function wrap(message: Record<string, unknown>, dimension: string | null) {
    fs.writeFileSync(path.join(dir, "system.txt"), "The accusation judge.");
    fs.writeFileSync(path.join(dir, "user.json"), JSON.stringify(message));
    const inherited = Object.fromEntries(
      Object.entries(process.env).filter(([name]) => name !== "EVAL_DIMENSION_ID" && name !== "EVAL_JSON_SCHEMA_FILE"),
    );
    const env = {
      ...inherited,
      PATH: `${path.join(dir, "bin")}${path.delimiter}${process.env.PATH ?? ""}`,
      EVAL_MODEL: "stand-in-model",
      EVAL_RUN_DIR: path.join(dir, "run"),
      ...(dimension === null ? {} : { EVAL_DIMENSION_ID: dimension }),
    };
    const wrapper = path.join(ROOT, "evaluation/config/wrappers/claude-judge.sh");
    // Run from the scratch folder, so a plain call's stand-in writes its verdict there, not in the repo.
    const result = spawnSync("bash", [wrapper, path.join(dir, "system.txt"), path.join(dir, "user.json")], { encoding: "utf8", env, cwd: dir });
    return { status: result.status, args: JSON.parse(fs.readFileSync(path.join(dir, "args.json"), "utf8")) as string[] };
  }

  it("writes the routes into the soundness judge's workspace", () => {
    const routes = judgeRoutes(mock);
    expect(wrap({ dimension_id: "cg_soundness", context: {}, case: mockRaw, routes }, "cg_soundness").status).toBe(0);
    const written = JSON.parse(fs.readFileSync(path.join(dir, "run", "evaluators", "cg_soundness", "routes.json"), "utf8"));
    expect(written).toEqual(routes);
  });

  it("makes a call that judges no dimension one plain call, on its system prompt", () => {
    const { status, args } = wrap({ prompt: "Rule.", context: {} }, null);
    expect(status).toBe(0);
    expect(args[args.indexOf("--system-prompt") + 1]).toBe("The accusation judge.");
    expect(fs.existsSync(path.join(dir, "run", "evaluators"))).toBe(false);
  });
});

describe("the soundness judge's version", () => {
  afterEach(() => vi.restoreAllMocks());

  it.each([
    "evaluation/blueprint/routes.ts",
    "evaluation/blueprint/skippable.ts",
    "packages/shared/src/clue-graph-route.ts",
    "packages/game-engine/src/clue-graph/judge-guidance.ts",
  ])("covers %s, and no other judge's does", (source) => {
    const judges = REGISTRY.filter((entry): entry is JudgeEntry => entry.type === "judge");
    const before = judges.map(judgeHash);
    const read = fs.readFileSync;
    vi.spyOn(fs, "readFileSync").mockImplementation(((file: fs.PathOrFileDescriptor, options?: unknown) => {
      const text = read(file, options as BufferEncoding);
      return String(file).endsWith(source) ? `${text}\n// changed` : text;
    }) as typeof fs.readFileSync);
    const after = judges.map(judgeHash);
    judges.forEach((entry, index) => {
      expect(after[index] !== before[index], entry.id).toBe(entry.id === "cg_soundness");
    });
  });
});
