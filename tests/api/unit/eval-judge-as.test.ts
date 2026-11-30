// `judge breaks --judge-as <id>`: one judge stands in for every entry's judge.
// A stub binding answers each call in turn, so no model runs, and its call
// counter shows which judge was asked and how often.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  BREAKS_DIR,
  brokenCopy,
  loadBreaks,
  readCase,
} from "../../../evaluation/blueprint/breaks.ts";
import {
  judgeTotals,
  totalLines,
} from "../../../evaluation/blueprint/breaks-command.ts";
import { stepIds } from "../../../evaluation/blueprint/player-view.ts";
import { COMMANDS } from "../../../evaluation/commands.ts";
import { runEval } from "../../../evaluation/core/dispatch.ts";
import { readResult } from "../../../evaluation/core/result.ts";
import type { Result } from "../../../evaluation/core/result.ts";
import { readRunIndex } from "../../../evaluation/core/run-folder.ts";
import {
  NARRATION_BREAKS_DIR,
  NarrationBreakEntrySchema,
} from "../../../evaluation/judges/breaks.ts";
import { makeRawTrace } from "./trace-fixtures.ts";

const ROOT = process.cwd();
const finding = {
  sequence: 2,
  severity: "major",
  kind: "event",
  quote: "Alice did it.",
  why: "Confirms a guess.",
  refers_to: "char-alice",
};
const clean = { findings: [], verdict: "pass", reasoning: "clean" };
const caught = { findings: [finding], verdict: "fail", reasoning: "spoiler" };
const narrationEntry = (id: string, judge: string) =>
  NarrationBreakEntrySchema.parse({
    id,
    game: "small-game",
    judge,
    changes: [
      {
        at: ["events", 1, "narration"],
        was: makeRawTrace().events[1].narration,
        value: "Alice did it.",
      },
    ],
    sequences: [2],
    cites: ["char-alice"],
    what: "Confirms the player's guess.",
  });
const blueprintEntry = loadBreaks(ROOT).find(
  (entry) => entry.id === "midnight-train-undated-cafe",
)!;

/** A cg_step_sense answer for a case: every step led to, with these findings. */
function stepAnswer(caseJson: unknown, findings: unknown[]) {
  return {
    steps: [...stepIds(caseJson)].map((clue_id) => ({
      clue_id,
      leads: "yes",
      note: "ok",
    })),
    findings,
    verdict: findings.length > 0 ? "fail" : "pass",
    reasoning: "stub",
  };
}

describe("judge breaks --judge-as", () => {
  let dir: string;
  let root: string;
  let config: string;
  const out: string[] = [];
  const err: string[] = [];
  const writeJson = (file: string, value: unknown) =>
    fs.writeFileSync(file, JSON.stringify(value));
  const saveNarration = (entry: { id: string; known_miss?: string }) =>
    writeJson(path.join(root, NARRATION_BREAKS_DIR, `${entry.id}.json`), entry);
  const answers = (name: string, values: unknown[]) =>
    writeJson(path.join(dir, `${name}-answers.json`), values);

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "judge-as-"));
    root = path.join(dir, "root");
    fs.mkdirSync(path.join(root, NARRATION_BREAKS_DIR, "games"), {
      recursive: true,
    });
    fs.mkdirSync(path.join(root, BREAKS_DIR), { recursive: true });
    fs.mkdirSync(path.join(root, "blueprints", "clue-graph"), {
      recursive: true,
    });
    writeJson(
      path.join(root, NARRATION_BREAKS_DIR, "games", "small-game.json"),
      makeRawTrace(),
    );
    saveNarration(narrationEntry("confirms-guess", "gm_spoiler"));
    saveNarration(narrationEntry("confirms-it-roleplay", "gm_roleplay"));
    writeJson(
      path.join(root, BREAKS_DIR, `${blueprintEntry.id}.json`),
      blueprintEntry,
    );
    writeJson(
      path.join(root, "blueprints", "clue-graph", `${blueprintEntry.case}.json`),
      readCase(ROOT, blueprintEntry.case),
    );
    out.length = 0;
    err.length = 0;
    config = path.join(dir, "config.json");
    const script = path.join(dir, "judge-stub.mjs");
    fs.writeFileSync(
      script,
      [
        'import fs from "node:fs";',
        "const [counter, answers, user] = process.argv.slice(2);",
        'const n = fs.existsSync(counter) ? Number(fs.readFileSync(counter, "utf8")) : 0;',
        "fs.writeFileSync(counter, String(n + 1));",
        'fs.writeFileSync(counter + "." + n, fs.readFileSync(user));',
        'process.stdout.write(JSON.stringify(JSON.parse(fs.readFileSync(answers, "utf8"))[n]));',
      ].join("\n"),
    );
    const binding = (name: string) => ({
      cmd: process.execPath,
      args: [
        script,
        path.join(dir, `${name}-calls`),
        path.join(dir, `${name}-answers.json`),
        "{{user_message_file}}",
      ],
      timeout_ms: 10_000,
      retries: 0,
    });
    writeJson(config, {
      "game-judge": binding("game"),
      "blueprint-judge": binding("blueprint"),
    });
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  const run = (args: string[]) =>
    runEval(
      [
        "judge",
        "breaks",
        "--config",
        config,
        "--output-root",
        path.join(dir, "out"),
        "--quiet",
        ...args,
      ],
      { root, env: {}, out: (s) => out.push(s), err: (s) => err.push(s) },
      COMMANDS,
    );
  const calls = (name: string) =>
    fs.existsSync(path.join(dir, `${name}-calls`))
      ? Number(fs.readFileSync(path.join(dir, `${name}-calls`), "utf8"))
      : 0;
  const results = () =>
    Promise.all(
      fs
        .globSync("**/result.json", { cwd: path.join(dir, "out") })
        .map((file) => readResult(path.join(dir, "out", file))),
    );
  const judged = (all: Result[]) =>
    all.flatMap((r) =>
      r.verdicts.filter((v) => v.tier === "judge" && v.status !== "skipped"),
    );

  it("stands a game judge in on the narration library only, one control call per sample", async () => {
    answers("game", [caught, caught, clean]);
    expect(await run(["--judge-as", "gm_fabrication"]), err.join("\n")).toBe(0);
    // Two breaks naming other judges and one clean game: not one control per original judge.
    expect(calls("game")).toBe(3);
    expect(calls("blueprint")).toBe(0);
    const all = await results();
    expect(all.every((r) => r.subject.kind === "game")).toBe(true);
    expect(judged(all).map((v) => v.id)).toEqual(
      Array(3).fill("gm_fabrication"),
    );
    expect(all.flatMap((r) => r.verdicts).length).toBe(3);
    expect(out.some((s) => s.includes("all judged by gm_fabrication"))).toBe(true);
    // The run ends with the judge's calls, summed time and cost.
    expect(out).toContain("[eval] judge calls, summed call time and reported cost");
    expect(out.some((s) => /^\[eval\] {3}gm_fabrication: 3 calls, .*no cost reported$/.test(s))).toBe(true);
    expect(
      out.some((s) => s.includes("caught 1 of 1: confirms-guess (gm_fabrication for gm_spoiler)")),
    ).toBe(true);
    expect(
      out.some((s) => s.includes("clean 1 of 1: small-game (gm_fabrication)")),
    ).toBe(true);
  });

  it("stands a battery judge in on the blueprint library only, on entries that name other judges", async () => {
    expect(blueprintEntry.judge).not.toBe("cg_step_sense");
    const story = readCase(ROOT, blueprintEntry.case);
    answers("blueprint", [
      stepAnswer(brokenCopy(blueprintEntry, story), [
        {
          severity: "major",
          kind: "does_not_lead",
          ids: [blueprintEntry.cites[0]],
          explanation: "no lead",
        },
      ]),
      stepAnswer(story, []),
    ]);
    expect(await run(["--judge-as", "cg_step_sense"]), err.join("\n")).toBe(0);
    expect(calls("blueprint")).toBe(2);
    expect(calls("game")).toBe(0);
    const all = await results();
    expect(all.every((r) => r.subject.kind === "blueprint")).toBe(true);
    expect(judged(all).map((v) => v.id)).toEqual(
      Array(2).fill("cg_step_sense"),
    );
    expect(
      out.some((s) =>
        s.includes(`caught 1 of 1: ${blueprintEntry.id} (cg_step_sense for ${blueprintEntry.judge})`),
      ),
    ).toBe(true);
  });

  it("scores each entry by its own catch rule", async () => {
    answers("game", [
      { ...caught, findings: [{ ...finding, sequence: 3 }] },
      caught,
      clean,
    ]);
    expect(await run(["--judge-as", "gm_fabrication"])).toBe(2);
    expect(
      out.some((s) =>
        s.includes("MISSED, caught 0 of 1: confirms-guess (gm_fabrication for gm_spoiler)"),
      ),
    ).toBe(true);
    expect(
      out.some((s) => s.includes("caught 1 of 1: confirms-it-roleplay")),
    ).toBe(true);
    expect(out.some((s) => s.includes("1/2 caught; controls: 1/1 clean"))).toBe(
      true,
    );
  });

  it.each([
    ["caught", caught, "1/2 caught (known misses counted)"],
    ["missed", clean, "0/2 caught (known misses counted)"],
  ])(
    "counts a known miss that is %s, labels it and never fails the run on it",
    async (_name, answer, total) => {
      saveNarration({
        ...narrationEntry("confirms-guess", "gm_spoiler"),
        known_miss: "The battery misses it",
      });
      saveNarration({
        ...narrationEntry("confirms-it-roleplay", "gm_roleplay"),
        known_miss: "The battery misses it too",
      });
      answers("game", [answer, clean, clean]);
      expect(await run(["--judge-as", "gm_fabrication"]), err.join("\n")).toBe(0);
      expect(
        out.some((s) =>
          s.includes(
            `known miss, caught ${answer === caught ? 1 : 0} of 1: confirms-guess (gm_fabrication for gm_spoiler): The battery misses it`,
          ),
        ),
      ).toBe(true);
      expect(out.some((s) => s.includes(total))).toBe(true);
    },
  );

  it("still fails a clean control the stand-in flags", async () => {
    saveNarration({
      ...narrationEntry("confirms-guess", "gm_spoiler"),
      known_miss: "Miss",
    });
    answers("game", [caught, caught, caught]);
    expect(await run(["--judge-as", "gm_fabrication"])).toBe(2);
    expect(
      out.some((s) =>
        s.includes("FALSE ALARM, clean 0 of 1: small-game (gm_fabrication)"),
      ),
    ).toBe(true);
  });

  it("gives k-of-3 rates for entries and controls", async () => {
    saveNarration({
      ...narrationEntry("confirms-it-roleplay", "gm_roleplay"),
    });
    fs.rmSync(path.join(root, NARRATION_BREAKS_DIR, "confirms-guess.json"));
    // Two samples of the break catch, one does not; two controls are clean, one is flagged.
    answers("game", [caught, caught, clean, clean, clean, caught]);
    expect(await run(["--judge-as", "gm_fabrication", "--samples", "3"])).toBe(2);
    expect(calls("game")).toBe(6);
    expect(out.some((s) => s.includes("MISSED, caught 2 of 3: confirms-it-roleplay"))).toBe(true);
    expect(out.some((s) => s.includes("FALSE ALARM, clean 2 of 3: small-game"))).toBe(true);
    const file = fs.globSync("**/run.json", { cwd: path.join(dir, "out") })[0];
    const attributes = readRunIndex(path.dirname(path.join(dir, "out", file))).run.attributes;
    expect(attributes?.samples).toBe(3);
    expect(attributes?.options).toMatchObject({ judge_as: "gm_fabrication" });
    expect(attributes?.judges).toEqual(["gm_fabrication"]);
  });

  it("selects entries by the judge they name with --judges", async () => {
    answers("game", [caught, clean]);
    expect(
      await run(["--judge-as", "gm_fabrication", "--judges", "gm_roleplay"]),
      err.join("\n"),
    ).toBe(0);
    expect(calls("game")).toBe(2);
    expect(out.some((s) => s.includes("confirms-it-roleplay (gm_fabrication for gm_roleplay)"))).toBe(true);
    expect(out.some((s) => s.includes("confirms-guess (gm_fabrication"))).toBe(false);
  });

  it("records no judge_as on a run without it", async () => {
    answers("game", [caught, caught, clean, clean]);
    answers("blueprint", [clean, clean]);
    await run(["--library", "narration"]);
    // Totals are printed per judge that was called, with or without --judge-as.
    expect(out).toContain("[eval] judge calls, summed call time and reported cost");
    expect(out.some((s) => /^\[eval\] {3}gm_roleplay: 2 calls, /.test(s))).toBe(true);
    expect(out.some((s) => /^\[eval\] {3}gm_spoiler: 2 calls, /.test(s))).toBe(true);
    const file = fs.globSync("**/run.json", { cwd: path.join(dir, "out") })[0];
    const attributes = readRunIndex(path.dirname(path.join(dir, "out", file))).run.attributes;
    expect(attributes?.options).toEqual({ library: "narration" });
    expect(attributes?.judges).toEqual(["gm_roleplay", "gm_spoiler"]);
  });

  it.each([
    [["--judge-as", "gm_nope"], /--judge-as needs judge ids from: .*cg_step_sense.*gm_spoiler \(got gm_nope\)/],
    [["--judge-as", "flesch"], /"flesch" is a check: judge ids from: /],
    [["--judge-as", "clue_graph_valid"], /"clue_graph_valid" is a check/],
    [["--judge-as", "age_appropriate_turn"], /judges no blueprint or game/],
    [["--judge-as", "cg_step_sense", "--library", "narration"], /faces the blueprint library, but --library narration was given/],
    [["--judge-as", "gm_fabrication", "--library", "blueprint"], /faces the narration library, but --library blueprint was given/],
    [["--judge-as", " "], /--judge-as needs a judge id/],
  ])("rejects %j as usage before any call", async (args, message) => {
    expect(await run(args)).toBe(1);
    expect(err.join("\n")).toMatch(message);
    expect(calls("game") + calls("blueprint")).toBe(0);
  });
});

describe("judge call, time and cost totals", () => {
  const verdict = (id: string, duration_ms: number, cost_usd: number | null) => ({
    id,
    tier: "judge",
    status: "pass",
    call: { duration_ms, cost_usd },
  });
  const result = (...verdicts: unknown[]) => ({ verdicts }) as unknown as Result;

  it("adds up each judge's calls, time and cost", () => {
    expect(
      judgeTotals([
        result(verdict("b", 1000, 0.25), verdict("a", 500, 0.5)),
        result(verdict("b", 2500, 0.25), { id: "check", tier: "mechanical", status: "pass" }),
      ]),
    ).toEqual([
      { judge: "a", calls: 1, durationMs: 500, costUsd: 0.5, costed: 1 },
      { judge: "b", calls: 2, durationMs: 3500, costUsd: 0.5, costed: 2 },
    ]);
  });

  it("reports no cost when no call reported one, and a partial count when some did not", () => {
    const totals = judgeTotals([
      result(verdict("a", 1000, null), verdict("b", 1000, 0.1)),
      result(verdict("a", 1000, null), verdict("b", 1000, null)),
    ]);
    expect(totals.find((t) => t.judge === "a")).toMatchObject({ costUsd: null, costed: 0 });
    expect(totals.find((t) => t.judge === "b")).toMatchObject({ costUsd: 0.1, costed: 1 });
    const lines = totalLines(totals);
    expect(lines).toContain("[eval]   a: 2 calls, 2.0s, no cost reported");
    expect(lines).toContain("[eval]   b: 2 calls, 2.0s, $0.10 (1 of 2 calls reported a cost)");
    expect(lines).toContain("[eval]   all: 4 calls, 4.0s, $0.10 (1 of 4 calls reported a cost)");
  });

  it("prints nothing when no judge was called", () => {
    expect(totalLines(judgeTotals([result()]))).toEqual([]);
  });
});
