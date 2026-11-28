// What a resolved action does to the game: the action it counts, the session
// change and the events to save.
// Pure: it takes data and returns data, so every rule here is unit-tested.

import type { TurnState } from "../../../shared/src/mystery-api-contracts.ts";
import { accusationsLeft } from "../accusations.ts";
import type { GameEventRow, GameSessionPatch, GameSessionRow, SaveEvent } from "../context.ts";
import {
  buildNarrationEvent,
  createNarrationDiagnostics,
  type InsertNarrationEventInput,
} from "../narration.ts";
import type { GameMode } from "../state-machine.ts";
import type { ActionOutcome } from "./types.ts";

export interface ActionTally {
  /** The game's count of actions once this one is played. */
  action_count: number;
  /** Whether this action is one the game counts. */
  counted: boolean;
}

/** A move, a search or starting a conversation adds one to the count (`docs/game.md`). */
export function countAction(actionCount: number, counts: boolean): ActionTally {
  return { action_count: counts ? actionCount + 1 : actionCount, counted: counts };
}

/** One event as the save writes it, with what logging it needs. */
export interface PlannedEvent {
  sequence: number;
  record: InsertNarrationEventInput;
  event: SaveEvent;
}

export interface TurnEffect {
  patch: GameSessionPatch;
  events: PlannedEvent[];
  state: TurnState;
  resulting_mode: GameMode;
}

export interface TurnEffectInput {
  game_id: string;
  session: GameSessionRow;
  /** The events played before this turn, which count the accusations spent. */
  history: Pick<GameEventRow, "event_type" | "payload">[];
  outcome: ActionOutcome;
  tally: ActionTally;
  /** The line as the player typed it. */
  input: string;
  /** The age the turn's narration was written at, recorded on each narrated event. */
  reading_age: number;
  /** The sequence the first event takes. */
  expected_sequence: number;
  now: string;
}

function planEvent(record: InsertNarrationEventInput, sequence: number): PlannedEvent {
  return { sequence, record, event: buildNarrationEvent(record, sequence) };
}

function actionRecord(input: TurnEffectInput): InsertNarrationEventInput {
  const { event } = input.outcome;
  return {
    session_id: input.game_id,
    event_type: event.event_type,
    actor: event.actor,
    payload: { ...event.payload, input: input.input },
    narration_parts: event.narration_parts,
    model: event.model,
    reading_age: input.reading_age,
    diagnostics: createNarrationDiagnostics({
      action: event.action,
      event_category: event.event_type,
      mode: event.mode,
      resulting_mode: input.outcome.resulting_mode,
      action_count: input.tally.action_count,
      counted: input.tally.counted,
      trigger: "player",
    }),
  };
}

function stateAfter(
  session: GameSessionRow,
  patch: GameSessionPatch,
  mode: GameMode,
  actionCount: number,
  accusations: number,
): TurnState {
  return {
    mode,
    action_count: actionCount,
    accusations_left: accusations,
    location: patch.current_location_id ?? session.current_location_id,
    current_talk_character:
      patch.current_talk_character_id === undefined
        ? session.current_talk_character_id
        : patch.current_talk_character_id,
  };
}

/** The whole of one turn's write, and where the game stands after it. */
export function turnEffect(input: TurnEffectInput): TurnEffect {
  const { outcome, tally } = input;
  const resultingMode = outcome.resulting_mode;

  const patch: GameSessionPatch = {
    ...outcome.patch,
    mode: resultingMode,
    action_count: tally.action_count,
    updated_at: input.now,
  };

  const events = [planEvent(actionRecord(input), input.expected_sequence)];

  return {
    patch,
    events,
    state: stateAfter(
      input.session,
      patch,
      resultingMode,
      tally.action_count,
      accusationsLeft([...input.history, ...events.map(({ event }) => event)]),
    ),
    resulting_mode: resultingMode,
  };
}
