// The turn function over a real SQLite file at a path of the test's own, with
// the mock narrator unless a test needs one it can steer.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GameTurnResponseSchema, NO_TURN_EVENT_TYPE, NoTurnLinePayloadSchema, type TurnPlayedResponse } from "@my2/shared";
import { createAIProviderFromProfile, type AIProvider } from "../../../packages/game-engine/src/ai-provider.ts";
import type { EngineAIProfile, EngineContext } from "../../../packages/game-engine/src/context.ts";
import { createLocalEngine, type LocalEngine } from "../../../packages/game-engine/src/context-local.ts";
import { RetriableAIError, SaveConflictError } from "../../../packages/game-engine/src/errors.ts";
import { JUDGE_TURNS } from "../../../packages/game-engine/src/accusations.ts";
import { playTurn, type TurnOptions } from "../../../packages/game-engine/src/turn/play-turn.ts";
import { NARRATOR_SPEAKER } from "../../testkit/src/fixtures.ts";
import { MOCK_CASE_ID, readMockCaseGraph } from "../../testkit/src/mock-case.ts";

const REPO_ROOT = process.cwd();

let dir: string;
let local: LocalEngine;
let ctx: EngineContext;
let gameId: string;

const silent = { log: () => {}, logError: () => {} };

function options(overrides: Partial<TurnOptions> = {}): TurnOptions {
  return { req: new Request("http://test/api/game-turn"), request_id: "req-1", logger: silent, ...overrides };
}

async function play(input: string, overrides: Partial<TurnOptions> = {}) {
  return GameTurnResponseSchema.parse(await playTurn(ctx, { game_id: gameId, input }, options(overrides)));
}

async function playAction(input: string, overrides: Partial<TurnOptions> = {}): Promise<TurnPlayedResponse> {
  const answer = await play(input, overrides);
  if (answer.kind !== "turn") throw new Error(`"${input}" did not play: ${JSON.stringify(answer)}`);
  return answer;
}

function storedEvents() {
  return local.db
    .prepare("select sequence, event_type, payload from game_events where session_id = ? order by sequence")
    .all(gameId)
    .map((row) => ({ sequence: Number(row.sequence), event_type: String(row.event_type), payload: JSON.parse(String(row.payload ?? "null")) }));
}

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "mystery-play-turn-"));
  local = createLocalEngine({
    repoRoot: REPO_ROOT,
    env: { MYSTERY_CONFIG_ROOT: dir },
    databasePath: path.join(dir, "database", "test", "game.db"),
  });
  ctx = local.contextFor({ id: local.players.ensure("Ada", 8).id });
  await startGame();
});

/** Saves a fresh game on the mock case at the kitchen, with its snapshot, as `gameId`. */
async function startGame() {
  gameId = crypto.randomUUID();
  await ctx.sessions.saveTurn({
    game_id: gameId,
    expected_sequence: 1,
    start: {
      player_id: ctx.player.id,
      blueprint_id: MOCK_CASE_ID,
      ai_profile_id: "default",
      mode: "explore",
      current_location_id: "loc-kitchen",
      action_count: 0,
      clue_graph_snapshot: readMockCaseGraph(),
    },
    events: [
      {
        event_type: "start",
        actor: "system",
        payload: null,
        narration: "Opening.",
        narration_parts: [{ text: "Opening.", speaker: NARRATOR_SPEAKER }],
        model: null,
      },
    ],
  });
}

afterEach(() => {
  local.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("playTurn, for a line that plays nothing", () => {
  it("answers without loading the narrator, and saves only a refusal and help", async () => {
    const createProvider = vi.fn();
    const profiles = vi.spyOn(ctx.aiProfiles, "getById");

    expect(await play("dance", { createProvider })).toMatchObject({ kind: "refused", reason: "unrecognized" });
    expect(await play("go to the moon", { createProvider })).toEqual({
      kind: "refused",
      reason: "invalid-target",
      hint: '"the moon" is not a valid destination. Try: Kitchen, Living Room, Alice.',
    });
    expect(await play("help", { createProvider })).toEqual({ kind: "view", view: "help", section: null, note: "Help menu opened." });
    expect(await play("characters", { createProvider })).toEqual({ kind: "view", view: "characters", section: "people", note: null });
    expect(await play("notebook", { createProvider })).toEqual({ kind: "view", view: "notebook", section: null, note: null });
    expect(await play("quit", { createProvider })).toEqual({ kind: "quit" });
    expect(await play("   ", { createProvider })).toMatchObject({ kind: "refused" });

    expect(createProvider).not.toHaveBeenCalled();
    expect(profiles).not.toHaveBeenCalled();
    expect(storedEvents().map(({ sequence, event_type }) => [sequence, event_type])).toEqual([
      [1, "start"],
      [2, NO_TURN_EVENT_TYPE],
      [3, NO_TURN_EVENT_TYPE],
      [4, NO_TURN_EVENT_TYPE],
    ]);
  });

  it("saves the line as typed and the answer read, and changes nothing in the session", async () => {
    const before = await ctx.sessions.getById(gameId);

    await play("  go to the moon  ");
    await play("Help");

    expect(await ctx.sessions.getById(gameId)).toEqual(before);
    const [refused, help] = local.db
      .prepare("select event_type, actor, narration, narration_parts, payload from game_events where session_id = ? order by sequence")
      .all(gameId)
      .slice(1)
      .map((row) => ({
        ...row,
        payload: NoTurnLinePayloadSchema.parse(JSON.parse(String(row.payload))),
        narration_parts: JSON.parse(String(row.narration_parts)),
      }));
    expect(refused).toMatchObject({
      actor: "system",
      payload: { input: "go to the moon", answered: "refused", reason: "invalid-target" },
      narration: '"the moon" is not a valid destination. Try: Kitchen, Living Room, Alice.',
      narration_parts: [{ speaker: { kind: "system" } }],
    });
    expect(help).toMatchObject({ payload: { input: "Help", answered: "help" }, narration: "Help menu opened." });
    expect(help.payload.reason).toBeUndefined();
  });

  it("is not in the narrator's history, and does not shift what a turn is saved after", async () => {
    await play("dance");
    await play("help");
    const seen: string[] = [];
    const watching = (profile: EngineAIProfile): AIProvider => {
      const inner = createAIProviderFromProfile(profile, { apiKey: null });
      return {
        profile: inner.profile,
        get resolvedModel() {
          return inner.resolvedModel;
        },
        generateNarration: (prompt, metadata) => {
          seen.push(prompt);
          return inner.generateNarration(prompt, metadata);
        },
        generateRoleOutput: (request) => {
          seen.push(request.prompt, JSON.stringify(request.context));
          return inner.generateRoleOutput(request);
        },
      };
    };

    const answer = await playAction("go to the Living Room", { createProvider: watching });

    expect(answer.events[0].sequence).toBe(4);
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.join("\n")).not.toContain("Help menu opened.");
    expect(seen.join("\n")).not.toContain(NO_TURN_EVENT_TYPE);
    expect(storedEvents().map((event) => event.event_type)).toEqual(["start", NO_TURN_EVENT_TYPE, NO_TURN_EVENT_TYPE, "move"]);
  });

  it("refuses to save a line that lost a race with another turn", async () => {
    const save = vi.spyOn(ctx.sessions, "saveTurn").mockRejectedValueOnce(new SaveConflictError(gameId, 2));

    await expect(play("dance")).rejects.toBeInstanceOf(SaveConflictError);
    save.mockRestore();
    expect(storedEvents()).toHaveLength(1);
  });
});

describe("playTurn, for each action", () => {
  it("moves: an action counted, the place changed, the line stored as typed", async () => {
    const answer = await playAction("  go to the Living Room  ");

    expect(answer.state).toEqual({
      mode: "explore",
      action_count: 1,
      accusations_left: 3,
      location: "loc-living-room",
      current_talk_character: null,
    });
    expect(answer.events).toHaveLength(1);
    expect(answer.events[0]).toMatchObject({
      sequence: 2,
      event_type: "move",
      payload: { location_id: "loc-living-room", input: "go to the Living Room" },
      narration_parts: [
        { text: "[Mock] You arrive at Living Room. The living room is cosy, with a sofa and a tall bookshelf. A board game is laid out on the low table. Bob is here." },
      ],
    });
    expect(storedEvents().at(-1)).toMatchObject({ sequence: 2, event_type: "move", payload: { input: "go to the Living Room" } });
    expect(await ctx.sessions.getById(gameId)).toMatchObject({ current_location_id: "loc-living-room", action_count: 1 });
  });

  it("searches: the clue found is recorded and the search counted", async () => {
    const answer = await playAction("look around");

    expect(answer.state.action_count).toBe(1);
    expect(answer.revealed_clues).toEqual([
      expect.objectContaining({ id: "clue_crumbs", source: "search", origin: expect.objectContaining({ kind: "location", location_id: "loc-kitchen" }) }),
    ]);
    expect((await ctx.sessions.getById(gameId))?.discovered_clues).toEqual(["clue_crumbs"]);
  });

  it("talks, asks and says goodbye: only walking up is counted", async () => {
    const talk = await playAction("talk to Alice");
    expect(talk.state).toMatchObject({ mode: "talk", action_count: 1, current_talk_character: "char-alice" });

    const ask = await playAction("Where were you at noon?");
    expect(ask.state).toMatchObject({ mode: "talk", action_count: 1 });
    expect(ask.events[0]).toMatchObject({ event_type: "ask", payload: { player_input: "Where were you at noon?", input: "Where were you at noon?" } });
    expect(ask.revealed_clues.map((clue) => [clue.id, clue.source])).toEqual([["alice_noon", "talk"]]);

    const bye = await playAction("bye");
    expect(bye.state).toMatchObject({ mode: "explore", action_count: 1, current_talk_character: null });
    expect(bye.events[0]).toMatchObject({ event_type: "end_talk", payload: { input: "bye" } });
  });

  it("accuses: the scene, back for nothing, the judge's questions, back that spends it, then a win", async () => {
    const start = await playAction("accuse");
    expect(start.events[0].event_type).toBe("accuse_start");
    expect(start.state).toMatchObject({ mode: "accuse", accusations_left: 3 });

    const back = await playAction("back");
    expect(back.events[0]).toMatchObject({ event_type: "accuse_back", payload: { input: "back" } });
    expect(back.state).toMatchObject({ mode: "explore", action_count: 0, accusations_left: 3 });

    // Nothing cited: the judge asks what shows it, so going back is still free.
    await playAction("accuse");
    const asked = await playAction("Maybe it was Bob?");
    expect(asked.events[0]).toMatchObject({
      event_type: "accuse_failed",
      payload: { player_reasoning: "Maybe it was Bob?", judge_result: "continue", role: "graph_judge", spent: false, clue_graph_accusation: { accused: "char-bob", cited: [], move: "clarify", ruling: null, hole: null } },
    });
    expect(asked.events[0].narration_parts.at(-1)?.text).toBe('You have 3 accusations left. Type "back" to go back: that is free.');
    expect(asked.result).toBeNull();
    expect(asked.state).toMatchObject({ mode: "accuse", action_count: 0, accusations_left: 3 });
    expect((await playAction("back")).state).toMatchObject({ mode: "explore", accusations_left: 3 });

    // One route to the culprit: the empty jar, and the score sheet that clears Bob.
    // The crumbs on the kitchen floor lead to the pantry shelf.
    await playAction("look around");
    await playAction("search the pantry shelf");
    // A line typed with `accuse` is the conversation's first; a name and a reason earn a probing question.
    const argued = await playAction("accuse Bob, because of the empty cookie jar.");
    expect(argued.events[0]).toMatchObject({ event_type: "accuse_failed", payload: { spent: false, clue_graph_accusation: { move: "probe" } } });
    expect(argued.events[0].narration_parts.at(-1)?.text).toBe('You have 3 accusations left. Type "back" to investigate more: that uses up this accusation.');
    expect(argued.state).toMatchObject({ mode: "accuse", accusations_left: 3 });
    // The conversation holds together: Bob still stands accused on the jar.
    const more = await playAction("He was hungry.");
    expect(more.events[0].payload).toMatchObject({ clue_graph_accusation: { accused: "char-bob", cited: ["clue_jar"], move: "doubt" } });
    const spentBack = await playAction("back");
    expect(spentBack.events[0]).toMatchObject({ event_type: "accuse_back", payload: { spent: true } });
    expect(spentBack.state).toMatchObject({ mode: "explore", accusations_left: 2 });

    await playAction("go to the Living Room");
    await playAction("look around");
    expect((await playAction("accuse Alice, because of the empty cookie jar.")).events[0].payload)
      .toMatchObject({ clue_graph_accusation: { accused: "char-alice", move: "probe" } });
    // A whole argument leaves the judge nothing to doubt: it rules.
    const verdict = await playAction("And the score sheet shows he was playing the board game all through noon.");
    expect(verdict.events[0]).toMatchObject({
      event_type: "accuse_resolved",
      payload: { judge_result: "win", role: "graph_ending", clue_graph_accusation: { accused: "char-alice", cited: ["clue_jar", "clue_score_sheet"], move: "rule", ruling: "proven", hole: null } },
    });
    // The judge rules, then the closing scene explains the case.
    expect(verdict.events[0].narration_parts.map((part) => part.text)).toEqual([
      "[Mock] Proven: your argument holds.",
      expect.stringMatching(/^\[Mock\] You solved it!/),
    ]);
    expect(verdict.result).toBe("win");
    expect(verdict.state).toMatchObject({ mode: "ended", accusations_left: 2 });
    expect((await ctx.sessions.getById(gameId))?.outcome).toBe("win");

    // Solved, every line is a question about the case, free, until done.
    const question = await playAction("Why did Alice take them?");
    expect(question.events[0]).toMatchObject({ event_type: "case_question", payload: { player_input: "Why did Alice take them?", role: "graph_case_question" } });
    expect(question.events[0].narration_parts[0].text).toContain("[Mock]");
    expect(question.state).toMatchObject({ mode: "ended", accusations_left: 2 });
    expect(await play("done")).toEqual({ kind: "quit" });
  });

  it("spends an accusation on each ruling of not proven, and ends the case lost when the last closes unproven", async () => {
    await playAction("look around");
    await playAction("search the pantry shelf");
    for (const left of [2, 1]) {
      expect((await playAction("accuse Bob because of the empty cookie jar")).state).toMatchObject({ mode: "accuse", accusations_left: left + 1 });
      await playAction("He was hungry.");
      const ruled = await playAction("He just did.");
      expect(ruled.events[0]).toMatchObject({
        event_type: "accuse_failed",
        payload: { spent: true, clue_graph_accusation: { move: "rule", ruling: "not_proven", hole: expect.any(String) } },
      });
      expect(ruled.events[0].narration_parts.at(-1)?.text).toBe(`That accusation is used up. You have ${left === 1 ? "1 accusation" : `${left} accusations`} left. Back to investigating.`);
      expect(ruled.state).toMatchObject({ mode: "explore", accusations_left: left });
    }
    const final = await playAction("accuse Bob because of the empty cookie jar");
    expect(final.events[0].narration_parts.at(-1)?.text).toBe('This is your last accusation. Typing "back" now ends the case.');
    const last = await playAction("back");
    expect(last.events[0]).toMatchObject({
      event_type: "accuse_resolved",
      payload: { judge_result: "lose", role: "graph_ending", player_reasoning: "back", closed_by: "back" },
    });
    expect(last.result).toBe("lose");
    expect(last.state).toMatchObject({ mode: "ended", accusations_left: 0 });
    expect(storedEvents().map((event) => event.event_type)).toEqual([
      "start", "search", "search",
      "accuse_failed", "accuse_failed", "accuse_failed",
      "accuse_failed", "accuse_failed", "accuse_failed",
      "accuse_failed", "accuse_resolved",
    ]);

    // Lost, the case keeps its answer: a question is refused.
    expect(await play("Who did it?")).toMatchObject({ kind: "refused" });
  });

  it("never forces the accusation: however many actions, back works, and the turn cap makes the judge rule", async () => {
    await playAction("look around");
    await playAction("search the pantry shelf");
    await ctx.sessions.update(gameId, { action_count: 40 });
    const judged: Array<Record<string, unknown>> = [];
    const watching = (profile: EngineAIProfile): AIProvider => {
      const inner = createAIProviderFromProfile(profile, { apiKey: null });
      return {
        profile: inner.profile,
        get resolvedModel() {
          return inner.resolvedModel;
        },
        generateNarration: (prompt, metadata) => inner.generateNarration(prompt, metadata),
        generateRoleOutput: (request) => {
          if (request.role === "graph_judge") judged.push({ role: request.role, ...request.context });
          return inner.generateRoleOutput(request);
        },
      };
    };

    const moved = await playAction("move to living room");
    expect(moved.state).toMatchObject({ mode: "explore", action_count: 41 });
    expect(moved.events.map((event) => event.event_type)).toEqual(["move"]);
    await playAction("accuse");
    expect((await playAction("back")).state).toMatchObject({ mode: "explore", action_count: 41 });

    // A name with nothing cited: the judge keeps asking why, and back stays free.
    const first = await playAction("accuse Bob", { createProvider: watching });
    expect(judged[0]).toMatchObject({ role: "graph_judge", graph_judge_context: { turns_left: JUDGE_TURNS, must_rule: false } });
    expect(judged[0]).not.toHaveProperty("forced_by_timeout");
    expect(first.state).toMatchObject({ mode: "accuse", action_count: 41, accusations_left: 3 });
    for (let turn = 2; turn < JUDGE_TURNS; turn += 1) {
      expect((await playAction("It was Bob")).events[0].payload).toMatchObject({ clue_graph_accusation: { move: "clarify" } });
    }
    const closed = await playAction("It was Bob", { createProvider: watching });
    expect(judged.at(-1)).toMatchObject({ graph_judge_context: { turns_left: 1, must_rule: true } });
    expect(closed.events[0]).toMatchObject({ event_type: "accuse_failed", payload: { spent: true, clue_graph_accusation: { move: "rule", ruling: "not_proven" } } });
    expect(closed.events[0].narration_parts.at(-1)?.text).toBe("That accusation is used up. You have 2 accusations left. Back to investigating.");
    expect(closed.state).toMatchObject({ mode: "explore", action_count: 41, accusations_left: 2 });
  });
});

describe("playTurn, when it cannot finish", () => {
  /** The mock narrator, with some of its calls replaced. */
  function steered(overrides: Partial<Pick<AIProvider, "generateNarration" | "generateRoleOutput">>) {
    return (profile: EngineAIProfile): AIProvider => {
      const inner = createAIProviderFromProfile(profile, { apiKey: null });
      return {
        profile: inner.profile,
        get resolvedModel() {
          return inner.resolvedModel;
        },
        generateNarration: overrides.generateNarration ?? ((prompt, metadata) => inner.generateNarration(prompt, metadata)),
        generateRoleOutput: overrides.generateRoleOutput ?? ((request) => inner.generateRoleOutput(request)),
      };
    };
  }

  it("answers with an error naming a chosen AI that has gone, and narrates nothing with mock", async () => {
    const before = await ctx.sessions.getById(gameId);
    const createProvider = vi.fn();
    local.aiSettings.setChoice("luna6");

    await expect(play("look around", { createProvider })).rejects.toMatchObject({
      name: "RequestRejectedError",
      status: 500,
      reason: "ai_unavailable",
      message: expect.stringMatching(/"luna6", is not in ai\.json/),
    });
    expect(createProvider).not.toHaveBeenCalled();
    expect(await ctx.sessions.getById(gameId)).toEqual(before);
    expect(storedEvents()).toHaveLength(1);
  });

  it("writes nothing when the narrator fails", async () => {
    const before = await ctx.sessions.getById(gameId);
    const failing = steered({
      generateRoleOutput: async () => {
        throw new Error("the model said something unreadable");
      },
    });

    await expect(play("look around", { createProvider: failing })).rejects.toMatchObject({
      name: "RetriableAIError",
      details: { code: "AI_INVALID_OUTPUT" },
    });
    expect(await ctx.sessions.getById(gameId)).toEqual(before);
    expect(storedEvents()).toHaveLength(1);
  });

  it("writes nothing when the narration never says a clue the notebook records", async () => {
    const before = await ctx.sessions.getById(gameId);
    const log = vi.fn();
    // The clue is found and noted, but the narration keeps to a few words and never says it.
    const terse = (profile: EngineAIProfile): AIProvider => {
      const inner = createAIProviderFromProfile(profile, { apiKey: null });
      return {
        profile: inner.profile,
        get resolvedModel() {
          return inner.resolvedModel;
        },
        generateNarration: (prompt, metadata) => inner.generateNarration(prompt, metadata),
        generateRoleOutput: async (request) => ({
          ...((await inner.generateRoleOutput(request)) as Record<string, unknown>),
          narration: "You look around. Mind the puddles!",
        }) as never,
      };
    };

    await expect(play("look around", { createProvider: terse, logger: { log, logError: vi.fn() } })).rejects.toMatchObject({
      name: "RetriableAIError",
      details: { code: "AI_INVALID_OUTPUT" },
    });
    expect(log).toHaveBeenCalledWith(
      "request.ai_retriable",
      expect.objectContaining({ error: "Clue-graph narration never says a clue the turn brings out", unsaid_clue_ids: ["clue_crumbs"] }),
    );
    expect(await ctx.sessions.getById(gameId)).toEqual(before);
    expect(storedEvents()).toHaveLength(1);
  });

  it("saves one of two turns that read the same game, and refuses the other", async () => {
    // Both turns are held at the narrator until both have read the game.
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let waiting = 0;
    const held = steered({
      async generateNarration() {
        waiting += 1;
        if (waiting === 2) release();
        await gate;
        return "[Held] You arrive.";
      },
    });

    const results = await Promise.allSettled([
      play("go to the living room", { createProvider: held }),
      play("go to the living room", { createProvider: held }),
    ]);

    expect(results.map((result) => result.status).sort()).toEqual(["fulfilled", "rejected"]);
    const refused = results.find((result) => result.status === "rejected") as PromiseRejectedResult;
    expect(refused.reason).toBeInstanceOf(SaveConflictError);
    expect(storedEvents().map((event) => event.sequence)).toEqual([1, 2]);
    expect((await ctx.sessions.getById(gameId))?.action_count).toBe(1);
  });

  it("refuses a game the player cannot see", async () => {
    const grace = local.contextFor({ id: local.players.ensure("Grace", 8).id });
    await expect(playTurn(grace, { game_id: gameId, input: "look around" }, options())).rejects.toMatchObject({
      name: "RequestRejectedError",
      status: 404,
    });
    expect(storedEvents()).toHaveLength(1);
  });

  it("passes a retriable narrator failure on unchanged", async () => {
    const busy = steered({
      generateNarration: async () => {
        throw new RetriableAIError("busy", { code: "OPENROUTER_TEMPORARY_FAILURE", status: 429 });
      },
    });

    await expect(play("move to living room", { createProvider: busy })).rejects.toMatchObject({
      details: { code: "OPENROUTER_TEMPORARY_FAILURE", status: 429 },
    });
    expect(storedEvents()).toHaveLength(1);
  });
});

describe("playTurn, keeping lore", () => {
  /** The mock narrator, recording every prompt and context it is sent, with its role outputs optionally rewritten. */
  function recording(seen: string[], rewrite: (role: string, output: unknown) => unknown = (_role, output) => output) {
    return (profile: EngineAIProfile): AIProvider => {
      const inner = createAIProviderFromProfile(profile, { apiKey: null });
      return {
        profile: inner.profile,
        get resolvedModel() {
          return inner.resolvedModel;
        },
        generateNarration: (prompt, metadata) => {
          seen.push(prompt);
          return inner.generateNarration(prompt, metadata);
        },
        generateRoleOutput: (request) => {
          seen.push(JSON.stringify(request.context));
          return inner.generateRoleOutput({ ...request, parse: (value) => request.parse(rewrite(request.role, value)) });
        },
      };
    };
  }

  it("saves the lore a turn tells, and hands it to every later turn it applies to", async () => {
    const seen: string[] = [];
    const createProvider = recording(seen);
    const moth = "A small brown moth flutters past you in Kitchen.";
    const tune = "Alice hums the same little tune when thinking.";

    await playAction("look around", { createProvider });
    expect(storedEvents().at(-1)?.payload.lore).toEqual([{ about: { location: "loc-kitchen" }, fact: moth }]);

    await playAction("talk to Alice", { createProvider });
    expect(seen.at(-1)).toContain(moth);
    expect(storedEvents().at(-1)?.payload.lore).toEqual([{ about: { character: "char-alice" }, fact: tune }]);

    await playAction("What is that tune you hum?", { createProvider });
    const line = JSON.parse(seen.at(-1)!).graph_talk_context;
    expect(line.lore).toEqual([
      { about: "Kitchen", fact: moth },
      { about: "Alice", fact: tune },
    ]);
    expect(storedEvents().at(-1)?.payload.lore).toBeUndefined();

    await playAction("bye", { createProvider });
    await playAction("go to the Living Room", { createProvider });
    expect(seen.at(-1)).not.toContain(moth);
    // Asking about Alice from another room still recalls what was told of her.
    await playAction("talk to Bob", { createProvider });
    await playAction("Have you seen Alice today?", { createProvider });
    expect(JSON.parse(seen.at(-1)!).graph_talk_context.lore).toEqual([
      { about: "Alice", fact: tune },
      { about: "Bob", fact: "Bob hums the same little tune when thinking." },
    ]);
    await playAction("bye", { createProvider });

    await playAction("go to the Kitchen", { createProvider });
    expect(seen.at(-1)).toContain(`- Kitchen: ${moth}`);
    // The room is described already, so a second look tells nothing new of it.
    await playAction("look around", { createProvider });
    expect(storedEvents().at(-1)?.payload.lore).toBeUndefined();
  });

  it("drops lore the case cannot place, or over the caps, with one log line, and keeps the rest", async () => {
    const logged: Array<[string, Record<string, unknown>]> = [];
    const logger = { log: (event: string, fields: Record<string, unknown> = {}) => void logged.push([event, fields]), logError: () => {} };
    const long = Array.from({ length: 41 }, () => "word").join(" ");
    const createProvider = recording([], (role, output) =>
      role === "graph_search"
        ? {
            ...(output as object),
            lore: [
              { about: { location: "the moon" }, fact: "The moon is cheese." },
              { about: { location: "loc-kitchen" }, fact: long },
              { about: { character: "Alice" }, fact: "Alice hums." },
              { about: {}, fact: "Nobody's." },
              { about: { location: "loc-kitchen" }, fact: "The tap drips." },
              { about: { location: "loc-kitchen" }, fact: "The kettle is blue." },
              { about: { location: "loc-kitchen" }, fact: "The clock ticks loudly." },
              { about: { location: "loc-kitchen" }, fact: "The mat says welcome." },
              "junk",
            ],
          }
        : output,
    );

    await playAction("look around", { createProvider, logger });

    expect(storedEvents().at(-1)?.payload.lore).toEqual([
      { about: { character: "char-alice" }, fact: "Alice hums." },
      { about: { location: "loc-kitchen" }, fact: "The tap drips." },
      { about: { location: "loc-kitchen" }, fact: "The kettle is blue." },
      { about: { location: "loc-kitchen" }, fact: "The clock ticks loudly." },
    ]);
    const drops = logged.filter(([event]) => event === "lore.dropped");
    expect(drops).toHaveLength(1);
    expect(drops[0][1]).toMatchObject({ game_id: gameId, action: "search", location_id: "loc-kitchen" });
    expect((drops[0][1].dropped as Array<{ reason: string }>).map((drop) => drop.reason)).toEqual([
      "unknown_id",
      "too_long",
      "names_nothing",
      "over_count",
      "no_fact",
    ]);
  });
});

describe("playTurn, keeping a character's own lies", () => {
  const ALICE_LIE = {
    character: "char-alice",
    says: "Alice says they have told the investigator nothing but the truth.",
    why: "Alice wants to keep what they hide hidden.",
  };
  const BOB_LIE = { says: "Bob says Alice was in the garden at noon.", why: "Bob wants to tease Alice." };

  /** The mock narrator, recording each talk context it is sent, with its talk reply optionally rewritten. */
  function talking(contexts: Array<Record<string, unknown>>, rewrite: (output: Record<string, unknown>) => unknown = (output) => output) {
    return (profile: EngineAIProfile): AIProvider => {
      const inner = createAIProviderFromProfile(profile, { apiKey: null });
      return {
        profile: inner.profile,
        get resolvedModel() {
          return inner.resolvedModel;
        },
        generateNarration: (prompt, metadata) => inner.generateNarration(prompt, metadata),
        generateRoleOutput: (request) => {
          if (request.role !== "graph_talk") return inner.generateRoleOutput(request);
          contexts.push(request.context.graph_talk_context as Record<string, unknown>);
          return inner.generateRoleOutput({ ...request, parse: (value) => request.parse(rewrite(value as Record<string, unknown>)) });
        },
      };
    };
  }

  it("saves a lie told by a character with something to hide with the lore, never in the notebook", async () => {
    const contexts: Array<Record<string, unknown>> = [];
    const createProvider = talking(contexts);
    await playAction("talk to Alice", { createProvider });
    const held = (await ctx.sessions.getById(gameId))?.discovered_clues;

    const answer = await playAction("Did you lie to me?", { createProvider });

    expect((contexts.at(-1)!.state as { may_lie: boolean }).may_lie).toBe(true);
    // The browser never gets the lie's reason, which names what Alice hides.
    expect(answer.events.every((event) => event.payload == null || !("lies" in event.payload))).toBe(true);
    const saved = storedEvents().at(-1)!;
    expect(saved.payload.lies).toEqual([ALICE_LIE]);
    expect(saved.payload.lore).toBeUndefined();
    expect(saved.payload.revealed_clue_ids).toEqual([]);
    expect((await ctx.sessions.getById(gameId))?.discovered_clues).toEqual(held);
  });

  it("hands a lie back on that character's later lines as untrue, and to nobody else", async () => {
    const contexts: Array<Record<string, unknown>> = [];
    const createProvider = talking(contexts);
    await playAction("talk to Alice", { createProvider });
    expect(contexts.at(-1)!.lies_told).toBeUndefined();
    await playAction("Did you lie to me?", { createProvider });

    await playAction("Where were you at noon?", { createProvider });
    const told = { says: ALICE_LIE.says, why: ALICE_LIE.why };
    expect(contexts.at(-1)!.lies_told).toEqual([told]);
    // Asked again, the lie is held to, not told anew.
    await playAction("Are you lying?", { createProvider });
    expect(storedEvents().at(-1)!.payload.lies).toBeUndefined();
    await playAction("bye", { createProvider });
    await playAction("talk to Alice", { createProvider });
    expect(contexts.at(-1)!.lies_told).toEqual([told]);
    await playAction("bye", { createProvider });

    await playAction("go to the Living Room", { createProvider });
    await playAction("talk to Bob", { createProvider });
    await playAction("Did Alice lie to me?", { createProvider });
    expect(contexts.at(-1)!.lies_told).toBeUndefined();
  });

  it("refuses a lie from a character with nothing to hide: the turn fails, unsaved", async () => {
    const contexts: Array<Record<string, unknown>> = [];
    await playAction("go to the Living Room", { createProvider: talking(contexts) });
    await playAction("talk to Bob", { createProvider: talking(contexts) });
    // The mock's Bob tells no lie when asked.
    await playAction("Did you lie to me?", { createProvider: talking(contexts) });
    expect((contexts.at(-1)!.state as { may_lie: boolean }).may_lie).toBe(false);
    expect(storedEvents().at(-1)!.payload.lies).toBeUndefined();

    const before = await ctx.sessions.getById(gameId);
    const count = storedEvents().length;
    const log = vi.fn();
    const lying = talking(contexts, (output) => ({ ...output, lies: [BOB_LIE] }));
    await expect(play("Where was Alice at noon?", { createProvider: lying, logger: { log, logError: vi.fn() } })).rejects.toMatchObject({
      name: "RetriableAIError",
      details: { code: "AI_INVALID_OUTPUT" },
    });
    expect(log).toHaveBeenCalledWith(
      "request.ai_retriable",
      expect.objectContaining({ error: "Clue-graph character told a lie with nothing to hide", character_id: "char-bob", lies: [BOB_LIE] }),
    );
    expect(await ctx.sessions.getById(gameId)).toEqual(before);
    expect(storedEvents()).toHaveLength(count);
  });

  it("keeps a lie told on the line that gives up the last secret: whether they may lie is read before the line", async () => {
    const contexts: Array<Record<string, unknown>> = [];
    const createProvider = talking(contexts);
    await playAction("look around", { createProvider });
    await playAction("search the pantry shelf", { createProvider });
    await playAction("go to the Living Room", { createProvider });
    await playAction("look around", { createProvider });
    await playAction("go to the Kitchen", { createProvider });
    await playAction("talk to Alice", { createProvider });
    const lie = { says: "Alice says she only meant to eat one cookie.", why: "She hopes to seem less greedy." };
    const confessing = talking(contexts, (output) => ({
      ...output,
      narration: `${String(output.narration)} "I only meant to eat one cookie," she sniffs.`,
      lies: [lie],
    }));

    await playAction("Explain clue_jar and clue_score_sheet to me.", { createProvider: confessing });

    const saved = storedEvents().at(-1)!;
    expect(saved.payload.revealed_clue_ids).toEqual(["alice_takes_back", "alice_confession"]);
    expect(saved.payload.lies).toEqual([{ character: "char-alice", ...lie }]);
    await playAction("Anything else?", { createProvider });
    expect((contexts.at(-1)!.state as { may_lie: boolean }).may_lie).toBe(false);
    expect(contexts.at(-1)!.lies_told).toEqual([lie]);
  });

  it("drops a lie the narration never says, with one log line, and keeps the turn", async () => {
    const contexts: Array<Record<string, unknown>> = [];
    await playAction("talk to Alice", { createProvider: talking(contexts) });
    const log = vi.fn();
    const unsaid = { says: "Alice says the moon is made of cheese.", why: "She wants to distract you." };
    const reporting = talking(contexts, (output) => ({ ...output, lies: [unsaid] }));

    await playAction("Where were you at noon?", { createProvider: reporting, logger: { log, logError: vi.fn() } });

    expect(storedEvents().at(-1)!.payload.lies).toBeUndefined();
    expect(log).toHaveBeenCalledWith("lies.unsaid", expect.objectContaining({ action: "ask", character_id: "char-alice", lies: [unsaid] }));
  });

  it("refuses a lie on a greeting, which answers nothing", async () => {
    const contexts: Array<Record<string, unknown>> = [];
    const lying = talking(contexts, (output) => ({ ...output, lies: [{ says: "Alice says the jar was full.", why: "She hides the cookies." }] }));
    await expect(play("talk to Alice", { createProvider: lying })).rejects.toMatchObject({ name: "RetriableAIError" });
    expect((contexts.at(-1)!.state as { may_lie: boolean }).may_lie).toBe(false);
    expect(storedEvents()).toHaveLength(1);
  });
});
