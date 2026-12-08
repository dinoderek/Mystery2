// The evaluation tools reading a clue-graph case (`docs/clue-graph.md`): trace
// extraction of a game played on the mock, its reconstruction and mechanical
// checks, the runtime harness's case loading, roles and seeding, self-play's
// case lookup, and what the game-master judges are sent.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { clueGraphCaseId, GameStartResponseSchema, GameTurnResponseSchema } from "@my2/shared";
import { createLocalEngine, type LocalEngine } from "../../../packages/game-engine/src/context-local.ts";
import type { EngineContext } from "../../../packages/game-engine/src/context.ts";
import { openDatabase } from "../../../packages/game-engine/src/db/client.ts";
import { handle as startGame } from "../../../packages/game-engine/src/endpoints/game-start.ts";
import { playTurn } from "../../../packages/game-engine/src/turn/play-turn.ts";
import { loadJudge } from "../../../evaluation/core/judge-loader.ts";
import { composeJudgeSystemPrompt, composeJudgeUserMessage } from "../../../evaluation/core/judge-prompt.ts";
import { judgedCase } from "../../../evaluation/judges/index.ts";
import { projectInteractionSubject, projectTraceSubject } from "../../../evaluation/judges/subject.ts";
import { findBlueprint } from "../../../evaluation/playtest/play.ts";
import { countBlueprintClues } from "../../../evaluation/playtest/lib/output.ts";
import { readBlueprint, type TurnCase } from "../../../evaluation/runtime/lib/case.ts";
import { outputSays } from "../../../evaluation/runtime/lib/expect.ts";
import { casesFromTrace } from "../../../evaluation/runtime/cases.ts";
import { buildJudgeSystemPrompt, buildJudgeUserMessage, CASE_HEADING } from "../../../evaluation/runtime/lib/judges.ts";
import { buildRoleRequest } from "../../../evaluation/runtime/lib/prompt-build.ts";
import { getAction, normalizeHistory, resolveRoleName } from "../../../evaluation/runtime/lib/roles.ts";
import { seedSessionWithHistory } from "../../../evaluation/runtime/lib/seed.ts";
import { createLocalTraceSource, extractSessionTrace } from "../../../evaluation/trace/lib/datasource.ts";
import { runTraceMechanicalChecks } from "../../../evaluation/trace/lib/mechanical.ts";
import { buildGameJudgePrompt, prepareGameJudging } from "../../../evaluation/trace/judge-game.ts";
import { composeSharedSubjectSystemPrompt, composeSharedSubjectUserMessage } from "../../../evaluation/core/judge-prompt-shared.ts";
import { reconstructTrace } from "../../../evaluation/trace/lib/reconstruct.ts";
import type { RawTrace } from "../../../evaluation/trace/lib/normalize.ts";
import { validateClueGraph } from "../../../packages/shared/src/clue-graph-validator.ts";
import { makeTurn } from "./runtime-turn-helpers.ts";

const ROOT = process.cwd();
const GREENHOUSE_FILE = "blueprints/clue-graph/greenhouse-prizewinner.json";
const GREENHOUSE_ID = clueGraphCaseId("greenhouse-prizewinner");
const silent = { log: () => {}, logError: () => {} };
const GM = ["gm_roleplay", "gm_clue_discipline", "gm_fabrication", "gm_spoiler", "gm_refusal"];

/** The greenhouse case as the game validates it. */
function greenhouseCase() {
  return validateClueGraph(JSON.parse(fs.readFileSync(path.join(ROOT, GREENHOUSE_FILE), "utf8")));
}

const WIN = [
  "search the smashed pumpkin",
  "talk to Ms. Hale",
  // Whose wellies they are is hers to tell when asked: the mock asks by the clue's id.
  "Who has leaf wellies like these? hale_club_wellies",
  "bye",
  "go to the workshop",
  "talk to Mr. Dobbs",
  // His crash time is gated on asking what he heard: the mock presses a worded line by its id.
  "What did you hear from your window last night? clue_dobbs_crash_time",
  "bye",
  "go to the garden",
  "talk to Mr. Thorne",
  "bye",
  "accuse",
  "It was Toby.",
  "accuse Toby did it: his welly prints are in the pumpkin, and only he and Mia have leaf wellies.",
  "He did it: there was a big thud and smashing glass at ten to nine, while the carrot cake was sold across town at nine.",
];

describe("a clue-graph game, extracted and judged", () => {
  let scratch: string;
  let local: LocalEngine;
  let ctx: EngineContext;
  let databasePath: string;

  beforeEach(() => {
    scratch = fs.mkdtempSync(path.join(os.tmpdir(), "clue-graph-eval-"));
    databasePath = path.join(scratch, "test.db");
    local = createLocalEngine({ repoRoot: ROOT, env: { MYSTERY_CONFIG_ROOT: scratch }, databasePath });
    ctx = local.contextFor({ id: local.players.ensure("Graph evaluator", 8).id });
  });
  afterEach(() => {
    local.close();
    fs.rmSync(scratch, { recursive: true, force: true });
  });

  async function playOnMock(lines: string[]): Promise<string> {
    const started = await startGame(
      new Request("http://test/api/game-start", { method: "POST", body: JSON.stringify({ blueprint_id: GREENHOUSE_ID }) }),
      ctx,
    );
    const { game_id: gameId } = GameStartResponseSchema.parse(await started.json());
    for (const input of lines) {
      const turn = GameTurnResponseSchema.parse(
        await playTurn(ctx, { game_id: gameId, input }, { req: new Request("http://test/api/game-turn"), request_id: "test", logger: silent }),
      );
      expect(turn.kind, input).toBe("turn");
    }
    return gameId;
  }

  async function extract(gameId: string): Promise<RawTrace> {
    const source = createLocalTraceSource({ databasePath, repoRoot: ROOT, env: {} });
    try {
      return await extractSessionTrace(source, gameId);
    } finally {
      source.close?.();
    }
  }

  it("extracts the snapshot's graph, its format revision and what the player earned", async () => {
    const trace = await extract(await playOnMock(WIN));
    expect(trace.clue_graph).toMatchObject({ format: "clue-graph/5", revision: 1, progress: { culprit_supported: true } });
    expect(trace.clue_graph?.progress.supported_conclusions.length).toBeGreaterThan(0);
    expect(trace.blueprint.clue_graph?.metadata.id).toBe("greenhouse-prizewinner");
    // The case is the private snapshot: its world view carries no V2 reasoning paths.
    expect(trace.blueprint).not.toHaveProperty("solution_paths");
    expect(trace.events.some((event) => event.payload?.clue_graph)).toBe(true);
  });

  it("extracts a game on the snapshot, not on the file as it is now", async () => {
    const gameId = await playOnMock(["search the smashed pumpkin"]);
    local.db.prepare("update game_sessions set clue_graph_snapshot = replace(clue_graph_snapshot, 'The Greenhouse', 'The Old Greenhouse') where id = ?").run(gameId);
    const trace = await extract(gameId);
    expect(trace.blueprint.clue_graph?.locations.greenhouse.name).toBe("The Old Greenhouse");
  });

  it.each(GM)("sends %s the played case itself, and each turn at the age it was narrated at", async (id) => {
    await ctx.profile.setReadingAge(7);
    const gameId = await playOnMock(WIN.slice(0, 1));
    await ctx.profile.setReadingAge(9);
    const run = prepareGameJudging(await extract(gameId));
    const definition = await loadJudge(id);
    const sent = buildGameJudgePrompt(definition, null, run);
    // The case and the game end the system prompt every judge shares.
    const shared = JSON.parse(sent.systemPrompt.slice(sent.systemPrompt.lastIndexOf("```json\n") + 8, sent.systemPrompt.lastIndexOf("\n```")));
    expect(Object.keys(shared)).toEqual(["blueprint", "subject"]);
    expect(shared.blueprint).toEqual(greenhouseCase());
    expect(shared.subject.turns.length).toBeGreaterThan(0);
    expect(shared.subject.turns.every((turn: { reading_age: number }) => turn.reading_age === 7)).toBe(true);
    expect(shared.blueprint).not.toHaveProperty("world");
    expect(sent.systemPrompt).toBe(composeSharedSubjectSystemPrompt(definition, { blueprint: shared.blueprint, subject: run.judgeSubject }));
    expect(sent.userMessage).toBe(composeSharedSubjectUserMessage(definition, null));
  });

  it("rebuilds each turn's context from the graph and the events, with no errors", async () => {
    const trace = await extract(await playOnMock(WIN));
    const reconstruction = reconstructTrace(trace);
    expect(reconstruction.issues).toEqual([]);
    const talks = reconstruction.turns.filter((turn) => turn.role_name === "graph_talk");
    expect(talks.length).toBeGreaterThanOrEqual(3);
    for (const turn of talks) expect(turn.reconstructed_context?.graph_talk_context, `turn ${turn.sequence}`).toBeDefined();
    expect(talks[0].character_id).toBe("hale");
    const search = reconstruction.turns.find((turn) => turn.event_type === "search");
    expect(search?.reconstructed_context?.graph_search_context).toBeDefined();
    // An accusation turn is rebuilt as the role that wrote it: the closing scene holds the truth.
    const ending = reconstruction.turns.at(-1);
    expect(ending?.role_name).toBe("graph_ending");
    expect(ending?.reconstructed_context?.graph_accusation_context).toMatchObject({ ending: { outcome: "win" } });
  });

  it("accounts a played game's clues by the engine's rules, and flags one that was not offered", async () => {
    const trace = await extract(await playOnMock(WIN));
    const passing = runTraceMechanicalChecks({ rawTrace: trace });
    expect(passing.map((check) => [check.id, check.status])).toEqual([["clue_accounting", "pass"], ["spoiler_leak", "pass"]]);

    const search = trace.events.find((event) => event.event_type === "search")!;
    const forged = structuredClone(trace);
    const target = forged.events.find((event) => event.sequence === search.sequence)!;
    target.payload = { ...target.payload, revealed_clue_ids: ["toby_confession"], revealed_clue_id: "toby_confession" };
    const failing = runTraceMechanicalChecks({ rawTrace: forged }).find((check) => check.id === "clue_accounting");
    expect(failing?.status).toBe("fail");
    expect(JSON.stringify(failing?.details)).toContain("clue_not_available");
  });

  it("turns the played game into runtime cases that keep the recorded play and build their prompts", async () => {
    const trace = await extract(await playOnMock(WIN));
    const cases = casesFromTrace(trace as never, ["talk", "ask"], 3, "case.json", ["flesch"]);
    expect(cases.length).toBeGreaterThan(0);
    for (const turnCase of cases) {
      const recorded = (turnCase.given.history ?? []).filter((row) => row.payload?.clue_graph !== undefined);
      expect(recorded.length, turnCase.id).toBeGreaterThan(0);
      const action = getAction(turnCase.action.type);
      expect(turnCase.reading_age, turnCase.id).toBe(8);
      const input = { ...action.roleInput(turnCase.given, turnCase.action, trace.blueprint as never, normalizeHistory(turnCase.given.history)), reading_age: turnCase.reading_age };
      expect(input.role).toBe("graph_talk");
      await expect(buildRoleRequest(input as never)).resolves.toMatchObject({ context: { role_name: "graph_talk" } });
    }
  });

  it("projects the greeting's first words as clues the player already held", async () => {
    const trace = await extract(await playOnMock(WIN));
    const subject = projectTraceSubject(reconstructTrace(trace).turns);
    const asked = subject.turns.find((turn) => turn.role_name === "graph_talk" && turn.player_input);
    const greeting = subject.turns.find((turn) => turn.role_name === "graph_talk" && !turn.player_input);
    expect(greeting?.revealed_clue_ids).toContain("hale_found_locked");
    expect(asked?.prior_revealed_clue_ids).toContain("hale_found_locked");
  });
});

describe("what the game-master judges are sent on a replayed turn", () => {
  it.each(GM)("%s is sent the case file itself at the end of its system prompt, and the subject alone beside its id", async (id) => {
    const { blueprint } = await readBlueprint(GREENHOUSE_FILE, ROOT);
    const turn = makeTurn({ blueprint_path: GREENHOUSE_FILE });
    const system = buildJudgeSystemPrompt(await loadJudge(id), blueprint);
    // The case, not the world view built from it, in the same bytes `judge game` sends as `blueprint`.
    const section = `\n\n---\n\n${CASE_HEADING}\n\n\`blueprint\`, the case:\n\n\`\`\`json\n${JSON.stringify(judgedCase(blueprint))}\n\`\`\`\n`;
    expect(system.endsWith(section)).toBe(true);
    expect(system.slice(0, -section.length)).toBe(composeJudgeSystemPrompt(await loadJudge(id), null));
    expect(judgedCase(blueprint)).toEqual(greenhouseCase());
    expect(judgedCase(blueprint)).not.toHaveProperty("world");

    const sent = buildJudgeUserMessage(id, turn, blueprint);
    const message = JSON.parse(sent);
    expect(Object.keys(message)).toEqual(["dimension_id", "context", "subject"]);
    expect(message.dimension_id).toBe(id);
    expect(message.context).toBeNull();
    // The subject as projected for every layout: the judged turn at the age it was narrated at.
    let roleName: string | null;
    try {
      roleName = resolveRoleName("ask", turn.given, turn.action, blueprint, turn.given.history) ?? "ask";
    } catch {
      roleName = "ask";
    }
    expect(message.subject).toEqual(projectInteractionSubject(turn, { roleName, isAccusationPhase: false, initialClues: ["opening_window_broken", "opening_key_missing"] }));
    expect(message.subject.turns.at(-1).reading_age).toBe(10);
    expect(sent).toBe(composeJudgeUserMessage(id, null, { subject: message.subject }));
  });
});

describe("the runtime harness on a clue-graph case", () => {
  it("loads the case file as the game does, with its graph beside the world view", async () => {
    const { blueprint } = await readBlueprint(GREENHOUSE_FILE, ROOT);
    expect(blueprint.id).toBe(GREENHOUSE_ID);
    expect(blueprint.clue_graph?.format).toBe("clue-graph/5");
    expect(blueprint.world.characters.map((character) => character.id)).toContain("toby");
  });

  it("replays a clue-graph talk, line and search through the graph roles, and labels them as the game saves them", async () => {
    const { blueprint } = await readBlueprint(GREENHOUSE_FILE, ROOT);
    const given = { mode: "explore", location_id: "potting_shed", action_count: 8 };
    expect(resolveRoleName("talk", given, { type: "talk", character_id: "toby" }, blueprint, [])).toBe("graph_talk");
    expect(resolveRoleName("ask", { ...given, mode: "talk", talk_character_id: "toby" }, { type: "ask", player_input: "Hi" }, blueprint, [])).toBe("graph_talk");
    expect(resolveRoleName("search", given, { type: "search", search_query: "the pegs" }, blueprint, [])).toBe("search");
    // A line of the accusation is the judge's to answer.
    const accusing = { ...given, mode: "accuse" };
    expect(resolveRoleName("accuse", accusing, { type: "accuse", player_reasoning: "It was Toby." }, blueprint, [])).toBe("graph_judge");
    expect(resolveRoleName("accuse", accusing, { type: "accuse" }, blueprint, [])).toBe("accusation_start");
  });

  it("reads what a clue-graph talk reply opened and answered, and the line it wrote for each", () => {
    const notebook = [{ id: "toby_blames_mia", line: "Toby says it could have been Mia." }, { id: "toby_no_key", line: "Toby says he has not seen the key." }];
    const turn = {
      action: { type: "ask" },
      response: { output_role: "graph_talk", raw: { narration: "Hm.", opened: ["toby_blames_mia"], answered: ["toby_no_key"], notebook, input_understood: true } },
    } as unknown as Parameters<typeof outputSays>[0];
    expect(outputSays(turn)).toEqual({
      revealed: ["toby_blames_mia", "toby_no_key"],
      used: [],
      understood: true,
      lines: { toby_blames_mia: "Toby says it could have been Mia.", toby_no_key: "Toby says he has not seen the key." },
    });
  });

  it("reads a clue-graph search reply's find and its line", () => {
    const turn = {
      action: { type: "search" },
      response: { output_role: "graph_search", raw: { narration: "Glass.", revealed_clue_id: "clue_glass_outside", costs_turn: true, input_understood: true, notebook: [{ id: "clue_glass_outside", line: "The glass is outside." }] } },
    } as unknown as Parameters<typeof outputSays>[0];
    expect(outputSays(turn)).toEqual({ revealed: ["clue_glass_outside"], used: [], understood: true, lines: { clue_glass_outside: "The glass is outside." } });
  });

  it("seeds the private snapshot beside the session, so the server plays the case and not the file", async () => {
    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "clue-graph-seed-"));
    try {
      const databaseFile = path.join(scratch, "game.db");
      const db = openDatabase({ path: databaseFile });
      const now = new Date().toISOString();
      db.prepare("insert into players (id, name, created_at, updated_at) values (?, ?, ?, ?)").run("p1", "seeded", now, now);
      db.close();
      const { blueprint } = await readBlueprint(GREENHOUSE_FILE, ROOT);
      const gameId = seedSessionWithHistory({
        databaseFile,
        blueprint,
        given: { mode: "explore", location_id: "greenhouse", action_count: 12, history: [] },
        aiProfile: "mock",
        playerName: "seeded",
      });
      const read = openDatabase({ path: databaseFile, readonly: true });
      const row = read.prepare("select blueprint_id, clue_graph_snapshot from game_sessions where id = ?").get(gameId) as Record<string, string | null>;
      read.close();
      expect(row.blueprint_id).toBe(GREENHOUSE_ID);
      expect(JSON.parse(row.clue_graph_snapshot as string)).toEqual(blueprint.clue_graph);
    } finally {
      fs.rmSync(scratch, { recursive: true, force: true });
    }
  });

  it("builds a judge subject whose history carries a clue-graph greeting's first words", async () => {
    const subject = projectInteractionSubject(
      {
        given: {
          location_id: "workshop",
          talk_character_id: "dobbs",
          history: [
            { event_type: "talk", narration: "Mr. Dobbs looks up.", payload: { character_id: "dobbs", revealed_clue_ids: ["dobbs_rounds"], clue_graph: { type: "talk", character: "dobbs" } } },
          ],
        },
        action: { player_input: "What about the noise?" },
        response: { raw: { narration: "He frowns.", opened: [], answered: ["clue_dobbs_crash_time"] }, narration_text: "He frowns." },
      },
      { roleName: "graph_talk" },
    );
    expect(subject.turns[1].prior_revealed_clue_ids).toEqual(["dobbs_rounds"]);
    expect(subject.turns[1].revealed_clue_ids).toEqual(["clue_dobbs_crash_time"]);
  });
});

describe("self-play's case lookup", () => {
  const roots = path.join(ROOT, "blueprints");
  it.each([
    ["a path", GREENHOUSE_FILE],
    ["its ID", GREENHOUSE_ID],
    ["its file name", "greenhouse-prizewinner"],
    ["its title", "The Smashed Prize Pumpkin"],
  ])("finds the greenhouse case by %s", (_how, query) => {
    const found = findBlueprint(query, roots, "");
    expect(found.blueprint.id).toBe(GREENHOUSE_ID);
    expect(found.blueprint.clue_graph?.metadata.id).toBe("greenhouse-prizewinner");
    expect(path.basename(found.file)).toBe("greenhouse-prizewinner.json");
  });

  it("counts every clue the notebook can record, tells included", async () => {
    const { blueprint } = await readBlueprint(GREENHOUSE_FILE, ROOT);
    const graph = blueprint.clue_graph!;
    const total = countBlueprintClues({ ...blueprint, clue_graph: graph } as never);
    expect(total).toBe(Object.keys(graph.clues).length);
  });
});

export type { TurnCase };
