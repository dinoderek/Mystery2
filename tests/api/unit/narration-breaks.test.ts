import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  BreakEntrySchema,
  BREAKS_DIR,
  loadBreaks,
  readCase,
} from "../../../evaluation/blueprint/breaks.ts";
import { COMMANDS } from "../../../evaluation/commands.ts";
import { runEval } from "../../../evaluation/core/dispatch.ts";
import { loadJudge } from "../../../evaluation/core/judge-loader.ts";
import { getJudgeEntry, judgesFor } from "../../../evaluation/core/registry.ts";
import { readResult } from "../../../evaluation/core/result.ts";
import { readRunIndex } from "../../../evaluation/core/run-folder.ts";
import {
  brokenGame,
  catchesNarration,
  checkNarrationLibrary,
  gameCites,
  loadNarrationBreaks,
  NARRATION_BREAKS_DIR,
  NarrationBreakEntrySchema,
} from "../../../evaluation/judges/breaks.ts";
import {
  buildGameJudgePrompt,
  prepareGameJudging,
} from "../../../evaluation/trace/judge-game.ts";
import { makeRawTrace } from "./trace-fixtures.ts";

const ROOT = process.cwd();
const clean = { findings: [], verdict: "pass", reasoning: "clean" };
const finding = {
  sequence: 2,
  severity: "major",
  kind: "confirmation",
  quote: "Alice did it.",
  why: "Confirms a guess.",
  refers_to: "char-alice",
};
const caught = { findings: [finding], verdict: "fail", reasoning: "spoiler" };
const makeEntry = () =>
  NarrationBreakEntrySchema.parse({
    id: "confirms-guess",
    game: "small-game",
    judge: "gm_spoiler",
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

describe("narration break contracts and offline gate", () => {
  it("checks every entry and fixture in the real library", () => {
    expect(() => checkNarrationLibrary(ROOT)).not.toThrow();
    for (const entry of loadNarrationBreaks(ROOT))
      expect(entry.judge).toMatch(/^gm_/);
  });
  it("restores Jack's lark denial as played: gm_fabrication, sequences 35 to 37, every change in those turns", () => {
    const lark = loadNarrationBreaks(ROOT).find((e) => e.id === "jack-forgets-the-lark")!;
    expect(lark.game).toBe("midnight-train-ee1db378");
    expect(lark.judge).toBe("gm_fabrication");
    expect(lark.sequences).toEqual([35, 36, 37]);
    const fixture = fs.readFileSync(path.join(ROOT, NARRATION_BREAKS_DIR, "games", `${lark.game}.json`), "utf8");
    const { events } = JSON.parse(fixture) as { events: { sequence: number }[] };
    const patched = new Set(lark.changes.map((change) => events[change.at[1] as number].sequence));
    expect(patched).toEqual(new Set([35, 36, 37]));
  });
  it("keeps the four refusals played in rosette game a8e6a43d as gm_refusal entries, one accusation reply each", () => {
    const game = "missing-blue-rosette-a8e6a43d";
    const refusals = loadNarrationBreaks(ROOT).filter((e) => e.game === game && e.judge === "gm_refusal");
    expect(refusals.map((e) => e.sequences).sort((a, b) => a[0] - b[0])).toEqual([[27], [28], [65], [66]]);
    const fixture = fs.readFileSync(path.join(ROOT, NARRATION_BREAKS_DIR, "games", `${game}.json`), "utf8");
    const { events } = JSON.parse(fixture) as { events: { sequence: number; event_type: string }[] };
    for (const entry of refusals) {
      for (const change of entry.changes) {
        const event = events[change.at[1] as number];
        expect(event.sequence, entry.id).toBe(entry.sequences[0]);
        expect(event.event_type, entry.id).toBe("accuse_failed");
      }
    }
  });
  it("covers every default gm_* game judge for each game in the real library", () => {
    const entries = loadNarrationBreaks(ROOT);
    const games = fs
      .readdirSync(path.join(ROOT, NARRATION_BREAKS_DIR, "games"))
      .filter((name) => name.endsWith(".json"))
      .map((name) => path.basename(name, ".json"));
    expect(games).toEqual(
      expect.arrayContaining([
        "midnight-train-ee1db378",
        "missing-blue-rosette-57613af7",
        "missing-blue-rosette-a8e6a43d",
      ]),
    );
    const battery = judgesFor("game").filter((j) => j.id.startsWith("gm_"));
    expect(battery.length).toBeGreaterThan(0);
    for (const game of games) {
      const covered = new Set(
        entries.filter((e) => e.game === game).map((e) => e.judge),
      );
      for (const judge of battery) expect(covered, game).toContain(judge.id);
    }
  });
  it("requires a listed sequence and optional citation on the same major finding", () => {
    const entry = makeEntry();
    expect(catchesNarration(entry, [finding])).toBe(true);
    for (const change of [
      { severity: "minor" },
      { sequence: 3 },
      { refers_to: "char-bob" },
    ]) {
      expect(catchesNarration(entry, [{ ...finding, ...change }])).toBe(false);
    }
    expect(
      catchesNarration(entry, [
        { ...finding, sequence: 3 },
        { ...finding, refers_to: "char-bob" },
      ]),
    ).toBe(false);
    expect(
      catchesNarration({ ...entry, cites: undefined }, [
        { ...finding, refers_to: null },
      ]),
    ).toBe(true);
  });
  it("is strict, names a game judge and only patches inside events", () => {
    for (const change of [
      { extra: 1 },
      { judge: "cg_soundness" },
      { game: "../game" },
      { sequences: [] },
      { cites: [] },
      { changes: [{ at: ["session", "id"], was: "a", value: "b" }] },
    ]) {
      expect(
        NarrationBreakEntrySchema.safeParse({ ...makeEntry(), ...change })
          .success,
      ).toBe(false);
    }
  });
  it("patches without changing the clean control", () => {
    const trace = makeRawTrace();
    const patched = brokenGame(makeEntry(), trace);
    expect(patched.events[1].narration).toBe("Alice did it.");
    expect(trace.events[1].narration).toBe(makeEntry().changes[0].was);
  });
  it("fails stale was, missing paths, sequences, citations and bad traces by entry id", () => {
    const entry = makeEntry();
    for (const changed of [
      { ...entry, changes: [{ ...entry.changes[0], was: "stale" }] },
      {
        ...entry,
        changes: [{ ...entry.changes[0], at: ["events", 999, "narration"] }],
      },
      { ...entry, sequences: [999] },
      { ...entry, cites: ["unknown-clue"] },
    ])
      expect(() => brokenGame(changed, makeRawTrace())).toThrow(
        /confirms-guess/,
      );
    for (const trace of [
      { ...makeRawTrace(), events: null },
      { ...makeRawTrace(), schema_version: "other" },
      { ...makeRawTrace(), blueprint: { clue_graph: {} } },
    ]) {
      expect(() => brokenGame(entry, trace)).toThrow(/confirms-guess/);
    }
    const invalid = {
      ...entry,
      changes: [{ at: ["events"], was: makeRawTrace().events, value: null }],
    };
    expect(() => brokenGame(invalid, makeRawTrace())).toThrow(
      /confirms-guess.*events array/,
    );
  });
  it("accepts case map ids, event ids and payload clue references, not prose", () => {
    const trace = makeRawTrace();
    trace.events[1].payload = {
      revealed_clue_ids: ["saved-clue"],
      clue_graph: { notebook: { "saved-note": "Words" }, opened: ["opened-secret"], cited: { "cited-secret": ["cited-clue"] } },
    };
    const ids = gameCites(trace);
    for (const id of [
      "char-alice",
      "clue_crumbs",
      "loc-kitchen",
      "opening",
      "e2",
      "saved-clue",
      "saved-note",
      "opened-secret",
      "cited-secret",
      "cited-clue",
    ])
      expect(ids.has(id), id).toBe(true);
    expect(ids.has(trace.events[1].narration)).toBe(false);
  });
});

describe("judge breaks libraries on stub bindings", () => {
  let dir: string;
  let root: string;
  let config: string;
  const out: string[] = [];
  const err: string[] = [];
  const writeJson = (file: string, value: unknown) =>
    fs.writeFileSync(file, JSON.stringify(value));
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "narration-breaks-"));
    root = path.join(dir, "root");
    fs.mkdirSync(path.join(root, NARRATION_BREAKS_DIR, "games"), {
      recursive: true,
    });
    fs.mkdirSync(path.join(root, BREAKS_DIR), { recursive: true });
    writeJson(
      path.join(root, NARRATION_BREAKS_DIR, "games", "small-game.json"),
      makeRawTrace(),
    );
    saveEntry(makeEntry());
    const bp = loadBreaks(ROOT).find(
      (entry) => entry.id === "midnight-train-undated-cafe",
    )!;
    writeJson(
      path.join(root, BREAKS_DIR, `${bp.id}.json`),
      // Without its measured known_miss, the stub run's blueprint miss fails it.
      BreakEntrySchema.parse({ ...bp, known_miss: undefined }),
    );
    fs.mkdirSync(path.join(root, "blueprints", "clue-graph"), {
      recursive: true,
    });
    writeJson(
      path.join(root, "blueprints", "clue-graph", `${bp.case}.json`),
      readCase(ROOT, bp.case),
    );
    out.length = 0;
    err.length = 0;
    config = path.join(dir, "config.json");
    const script = path.join(dir, "judge-stub.mjs");
    fs.writeFileSync(
      script,
      [
        'import fs from "node:fs";',
        "const [counter, answers, system, user] = process.argv.slice(2);",
        'const n = fs.existsSync(counter) ? Number(fs.readFileSync(counter, "utf8")) : 0;',
        "fs.writeFileSync(counter, String(n + 1));",
        'fs.writeFileSync(counter + "." + n, JSON.stringify({ system: fs.readFileSync(system, "utf8"), user: fs.readFileSync(user, "utf8") }));',
        'process.stdout.write(JSON.stringify(JSON.parse(fs.readFileSync(answers, "utf8"))[n]));',
      ].join("\n"),
    );
    const binding = (name: string) => ({
      cmd: process.execPath,
      args: [
        script,
        path.join(dir, `${name}-calls`),
        path.join(dir, `${name}-answers.json`),
        "{{system_prompt_file}}",
        "{{user_message_file}}",
      ],
      timeout_ms: 10_000,
      retries: 0,
    });
    writeJson(config, {
      "game-judge": binding("game"),
      "blueprint-judge": binding("blueprint"),
    });
    answers([caught, clean]);
    writeJson(path.join(dir, "blueprint-answers.json"), [clean, clean]);
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));
  function saveEntry(entry: ReturnType<typeof makeEntry>) {
    writeJson(path.join(root, NARRATION_BREAKS_DIR, `${entry.id}.json`), entry);
  }
  function answers(values: unknown[]) {
    writeJson(path.join(dir, "game-answers.json"), values);
  }
  const run = (args: string[] = []) =>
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
    fs
      .globSync("**/result.json", { cwd: path.join(dir, "out") })
      .map((file) => readResult(path.join(dir, "out", file)));

  it("judges patched and clean games on the same reconstructed path as judge game", async () => {
    expect(await run(["--library", "narration"]), err.join("\n")).toBe(0);
    expect(calls("game")).toBe(2);
    expect(calls("blueprint")).toBe(0);
    const expected = buildGameJudgePrompt(
      await loadJudge(getJudgeEntry("gm_spoiler")),
      null,
      prepareGameJudging(brokenGame(makeEntry(), makeRawTrace())),
    );
    const sent = JSON.parse(
      fs.readFileSync(path.join(dir, "game-calls.0"), "utf8"),
    );
    expect(sent).toEqual({
      system: expected.systemPrompt,
      user: expected.userMessage,
    });
    const all = await Promise.all(results());
    expect(all.every((r) => r.subject.kind === "game")).toBe(true);
    expect(
      all.find((r) => r.subject.id === "confirms-guess")?.verdicts[0],
    ).toMatchObject({ status: "fail", expected: { met: true } });
  });
  it.each([{ severity: "minor" }, { sequence: 3 }, { refers_to: "char-bob" }])(
    "does not count an unrelated finding: %j",
    async (change) => {
      answers([{ ...caught, findings: [{ ...finding, ...change }] }, clean]);
      expect(await run(["--library", "narration"])).toBe(2);
      expect(out.some((s) => s.includes("MISSED, caught 0 of 1"))).toBe(true);
    },
  );
  it("treats a major control finding as a false alarm", async () => {
    answers([caught, caught]);
    expect(await run(["--library", "narration"])).toBe(2);
    expect(
      out.some((s) => s.includes("FALSE ALARM, clean 0 of 1: small-game")),
    ).toBe(true);
  });
  it("runs only blueprint when selected", async () => {
    expect(await run(["--library", "blueprint"])).toBe(2);
    expect(calls("blueprint")).toBe(2);
    expect(calls("game")).toBe(0);
  });
  it("runs both libraries by default", async () => {
    expect(await run()).toBe(2);
    expect(calls("blueprint")).toBe(2);
    expect(calls("game")).toBe(2);
  });
  it("rejects an unknown library as usage", async () => {
    expect(await run(["--library", "other"])).toBe(1);
    expect(err.join("\n")).toContain("--library needs blueprint or narration");
    expect(calls("game")).toBe(0);
  });
  it.each([0, 2, 3])(
    "reports known misses caught %i of 3 without failing",
    async (hits) => {
      saveEntry({ ...makeEntry(), known_miss: "Pattern missed" });
      answers([
        ...Array.from({ length: 3 }, (_, i) => (i < hits ? caught : clean)),
        clean,
        clean,
        clean,
      ]);
      expect(await run(["--library", "narration", "--samples", "3"])).toBe(0);
      expect(calls("game")).toBe(6);
      expect(
        out.some((s) => s.includes(`known miss, caught ${hits} of 3`)),
      ).toBe(true);
      expect(out.some((s) => s.includes("now caught: remove known_miss"))).toBe(
        hits === 3,
      );
      const file = fs.globSync("**/run.json", {
        cwd: path.join(dir, "out"),
      })[0];
      expect(
        readRunIndex(path.dirname(path.join(dir, "out", file))).run.attributes
          ?.samples,
      ).toBe(3);
    },
  );
  it("requires every sample to catch an unmarked entry", async () => {
    answers([caught, clean, caught, clean, clean, clean]);
    expect(await run(["--library", "narration", "--samples", "3"])).toBe(2);
    expect(out.some((s) => s.includes("MISSED, caught 2 of 3"))).toBe(true);
  });
  it("still fails controls for a known miss", async () => {
    saveEntry({ ...makeEntry(), known_miss: "Miss" });
    answers([clean, caught]);
    expect(await run(["--library", "narration"])).toBe(2);
  });
  it("reports invalid judge replies as judge errors", async () => {
    answers([{}, clean]);
    expect(await run(["--library", "narration"])).toBe(2);
  });
  it("enforces all default judges once a game exists, while allowing an empty library", () => {
    expect(() => checkNarrationLibrary(root)).toThrow(
      /missing entries.*gm_roleplay/,
    );
    for (const judge of judgesFor("game"))
      saveEntry({
        ...makeEntry(),
        id: judge.id.replaceAll("_", "-"),
        judge: judge.id,
      });
    expect(() => checkNarrationLibrary(root)).not.toThrow();
    writeJson(
      path.join(root, NARRATION_BREAKS_DIR, "games", "other-game.json"),
      makeRawTrace(),
    );
    expect(() => checkNarrationLibrary(root)).toThrow(
      /other-game missing entries.*gm_spoiler/,
    );
    fs.rmSync(path.join(root, NARRATION_BREAKS_DIR), { recursive: true });
    expect(() => checkNarrationLibrary(root)).not.toThrow();
  });
  it("names files with wrong ids and stale library entries", () => {
    saveEntry({ ...makeEntry(), sequences: [999] });
    expect(() => checkNarrationLibrary(root)).toThrow(/confirms-guess.*999/);
    writeJson(path.join(root, NARRATION_BREAKS_DIR, "wrong.json"), makeEntry());
    expect(() => loadNarrationBreaks(root)).toThrow(/wrong.json/);
  });
});
