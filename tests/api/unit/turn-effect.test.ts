// The action count and the action a line plays, from fixed inputs.

import { describe, expect, it } from "vitest";

import type { GameSessionRow } from "../../../packages/game-engine/src/context.ts";
import { BadRequestError } from "../../../packages/game-engine/src/errors.ts";
import { countAction, turnEffect } from "../../../packages/game-engine/src/turn/effect.ts";
import { planAction } from "../../../packages/game-engine/src/turn/plan.ts";
import type { ActionOutcome } from "../../../packages/game-engine/src/turn/types.ts";
import { NARRATOR_SPEAKER } from "../../testkit/src/fixtures.ts";

const NOW = "2026-11-14T10:00:00.000Z";

function session(overrides: Partial<GameSessionRow> = {}): GameSessionRow {
  return {
    id: "g1",
    player_id: "p1",
    blueprint_id: "bp",
    ai_profile_id: "default",
    mode: "explore",
    current_location_id: "loc-kitchen",
    current_talk_character_id: null,
    action_count: 5,
    discovered_clues: [],
    outcome: null,
    created_at: NOW,
    updated_at: NOW,
    ...overrides,
  };
}

function outcome(overrides: Partial<ActionOutcome> = {}): ActionOutcome {
  return {
    event: {
      event_type: "move",
      actor: "system",
      payload: { location_id: "loc-hall", location_name: "Hall" },
      narration_parts: [{ text: "You arrive.", speaker: NARRATOR_SPEAKER }],
      model: "mock/model",
      action: "move",
      mode: "explore",
    },
    counts_action: true,
    resulting_mode: "explore",
    patch: { current_location_id: "loc-hall", current_talk_character_id: null },
    revealed_clues: [],
    result: null,
    ...overrides,
  };
}

type HistoryRow = { event_type: string; payload: Record<string, unknown> | null };

function effectOf(game: GameSessionRow, played: ActionOutcome, history: HistoryRow[] = []) {
  return turnEffect({
    game_id: "g1",
    session: game,
    history,
    outcome: played,
    tally: countAction(game.action_count, played.counts_action),
    input: "go to the hall",
    reading_age: 9,
    expected_sequence: 7,
    now: NOW,
  });
}

describe("countAction", () => {
  it("adds one for an action the game counts, and nothing otherwise", () => {
    expect(countAction(5, true)).toEqual({ action_count: 6, counted: true });
    expect(countAction(0, true)).toEqual({ action_count: 1, counted: true });
    expect(countAction(5, false)).toEqual({ action_count: 5, counted: false });
  });
});

describe("turnEffect", () => {
  it("saves the action's change with the action counted, and its event with the typed line", () => {
    const effect = effectOf(session(), outcome());

    expect(effect.patch).toEqual({
      current_location_id: "loc-hall",
      current_talk_character_id: null,
      mode: "explore",
      action_count: 6,
      updated_at: NOW,
    });
    expect(effect.events).toHaveLength(1);
    const [move] = effect.events;
    expect(move.sequence).toBe(7);
    expect(move.event).toMatchObject({ event_type: "move", narration: "You arrive.", model: "mock/model" });
    expect(move.event.payload).toMatchObject({
      location_name: "Hall",
      input: "go to the hall",
      reading_age: 9,
      diagnostics: { sequence: 7, action_count: 6, counted: true },
    });
    expect(effect.state).toEqual({
      mode: "explore",
      action_count: 6,
      accusations_left: 3,
      location: "loc-hall",
      current_talk_character: null,
    });
  });

  it("keeps the count and the conversation for an action the game does not count", () => {
    const talking = session({ mode: "talk", current_talk_character_id: "char-alice" });
    const ask = outcome({
      event: { ...outcome().event, event_type: "ask", action: "ask", mode: "talk" },
      counts_action: false,
      resulting_mode: "talk",
      patch: { discovered_clues: ["clue-1"] },
    });

    const effect = effectOf(talking, ask);

    expect(effect.patch).toMatchObject({ discovered_clues: ["clue-1"], mode: "talk", action_count: 5 });
    expect(effect.state).toEqual({
      mode: "talk",
      action_count: 5,
      accusations_left: 3,
      location: "loc-kitchen",
      current_talk_character: "char-alice",
    });
  });

  it("goes on counting with no limit, and never forces the accusation", () => {
    const effect = effectOf(session({ action_count: 99 }), outcome());

    expect(effect.patch).toMatchObject({ mode: "explore", action_count: 100 });
    expect(effect.events.map((planned) => planned.event.event_type)).toEqual(["move"]);
  });

  it("records no age on an event the narrator did not write", () => {
    const back = outcome({
      event: { ...outcome().event, event_type: "accuse_back", action: "accuse_back", mode: "accuse", model: null },
      counts_action: false,
    });

    expect(effectOf(session({ mode: "accuse" }), back).events[0].event.payload).not.toHaveProperty("reading_age");
  });

  it("ends the case with the accusation's result", () => {
    const resolved = outcome({
      event: { ...outcome().event, event_type: "accuse_resolved", action: "accuse_reasoning", mode: "accuse" },
      counts_action: false,
      resulting_mode: "ended",
      patch: { outcome: "win", current_talk_character_id: null },
      result: "win",
    });

    const effect = effectOf(session({ mode: "accuse" }), resolved);

    expect(effect.patch).toMatchObject({ mode: "ended", outcome: "win", action_count: 5 });
    expect(effect.events[0].event.payload).toMatchObject({ diagnostics: { mode: "accuse", resulting_mode: "ended" } });
    expect(effect.state.accusations_left).toBe(3);
  });

  it("counts the accusations left from the events, this turn's included", () => {
    // A round that closed its accusation unproven, spending one.
    const failed = (): HistoryRow => ({ event_type: "accuse_failed", payload: { judge_result: "continue", spent: true } });
    const failure = outcome({
      event: { ...outcome().event, event_type: "accuse_failed", payload: { judge_result: "continue", spent: true }, action: "accuse_reasoning", mode: "accuse" },
      counts_action: false,
      resulting_mode: "explore",
      patch: { outcome: null, current_talk_character_id: null },
    });
    expect(effectOf(session(), outcome()).state.accusations_left).toBe(3);
    expect(effectOf(session({ mode: "accuse" }), failure).state).toMatchObject({ mode: "explore", accusations_left: 2 });
    expect(effectOf(session({ mode: "accuse" }), failure, [failed()]).state.accusations_left).toBe(1);

    const lost = outcome({
      event: { ...failure.event, event_type: "accuse_resolved", payload: { judge_result: "lose" } },
      resulting_mode: "ended",
      patch: { outcome: "lose", current_talk_character_id: null },
      result: "lose",
    });
    expect(effectOf(session({ mode: "accuse" }), lost, [failed(), failed()]).state).toMatchObject({
      mode: "ended",
      accusations_left: 0,
    });
  });
});

describe("planAction", () => {
  it("plays each explore action as itself", () => {
    const explore = session();
    expect(planAction({ type: "move", destination: "loc-hall" }, explore)).toEqual({ kind: "move", destination: "loc-hall" });
    expect(planAction({ type: "search", query: null }, explore)).toEqual({ kind: "search", query: null });
    expect(planAction({ type: "talk", character_id: "char-alice" }, explore)).toEqual({ kind: "talk", character_id: "char-alice" });
  });

  it("starts the accusation, or judges it at once when the line carries the reasoning", () => {
    expect(planAction({ type: "accuse", reasoning: null }, session())).toEqual({ kind: "accuse_start" });
    expect(planAction({ type: "accuse", reasoning: "Bob did it" }, session())).toEqual({
      kind: "accusation",
      reasoning: "Bob did it",
    });
  });

  it("asks about a case only once it is won", () => {
    const question = { type: "case_question" as const, question: "Why?" };
    expect(planAction(question, session({ mode: "ended", outcome: "win" }))).toEqual({ kind: "case_question", question: "Why?" });
    expect(() => planAction(question, session({ mode: "ended", outcome: "lose" }))).toThrow(BadRequestError);
    expect(() => planAction(question, session())).toThrow(BadRequestError);
  });

  it("goes back from the accusation, and only from there", () => {
    expect(planAction({ type: "back" }, session({ mode: "accuse" }))).toEqual({ kind: "accuse_back" });
    expect(() => planAction({ type: "back" }, session())).toThrow(BadRequestError);
  });

  it("says a line to the person being talked to, or to the accusation", () => {
    const talking = session({ mode: "talk", current_talk_character_id: "char-alice" });
    expect(planAction({ type: "ask", question: "Where were you?" }, talking)).toEqual({
      kind: "ask",
      question: "Where were you?",
      character_id: "char-alice",
    });
    expect(planAction({ type: "end_talk" }, talking)).toEqual({ kind: "end_talk", character_id: "char-alice" });
    expect(planAction({ type: "ask", question: "It was Bob" }, session({ mode: "accuse" }))).toEqual({
      kind: "accusation",
      reasoning: "It was Bob",
    });
  });

  it("refuses an action the mode does not allow, or a conversation that is not happening", () => {
    expect(() => planAction({ type: "move", destination: "loc-hall" }, session({ mode: "talk" }))).toThrow(BadRequestError);
    expect(() => planAction({ type: "search", query: null }, session({ mode: "ended" }))).toThrow(BadRequestError);
    expect(() => planAction({ type: "end_talk" }, session({ mode: "talk" }))).toThrow("No active conversation to end");
  });
});
