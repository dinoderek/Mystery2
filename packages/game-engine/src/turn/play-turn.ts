// One typed line, played. The steps, each written once:
//
// 1. Load the history, the session (scoped to the profile), the blueprint and
//    the profile's reading age.
// 2. Parse the line against the session's mode, place and the people present.
// 3. Answer a line that is not an action at once: a refusal, a view, quit, or
//    a change of age. A refusal and `help` are saved, as lines the game does
//    not count; so is the `age_change` when the age differs from the last one the
//    game recorded.
// 4. Check the action is allowed in this mode.
// 5. Resolve it: load the narrator and call the model.
// 6. Work out the effect: the session change, the events and the action
//    counted. An age that changed
//    since the game last recorded one is saved first, before the narration.
// 7. Save once.
// 8. Answer from what was saved.

import type { PlayableCase } from "../../../shared/src/playable-case.ts";
import { completesNotebookLink, markClues, notebookMarks } from "../clue-graph/notebook-view.ts";
import { sessionCase } from "../session-case.ts";
import { requestReadingAge } from "../reading-age.ts";
import type { GameTurnRequest, GameTurnResponse, TurnAgeResponse, TurnChoice, TurnPlayedResponse } from "../../../shared/src/mystery-api-contracts.ts";
import { AIConfigError } from "../ai-config.ts";
import { createAIProviderFromProfile, type AIProvider } from "../ai-provider.ts";
import { HELP_NOTE, interpretLine, type GameAction, type GrammarState, type Interpretation } from "../command-grammar.ts";
import { playOf } from "../clue-graph/history.ts";
import { visibleSpots } from "../clue-graph/play.ts";
import type { EngineAIProfile, EngineContext, GameSessionRow, SaveEvent } from "../context.ts";
import { RequestRejectedError, SaveConflictError } from "../errors.ts";
import type { LogWriter } from "../logging.ts";
import { clientPayload, logNarrationEventSaved } from "../narration.ts";
import { countAction, turnEffect, type TurnEffect } from "./effect.ts";
import { nextSequenceAfter, noTurnEvent, playedEvents } from "./no-turn.ts";
import { planAction } from "./plan.ts";
import { ageChange, lastRecordedAge } from "./age-change.ts";
import { resolveAccusation, resolveAccuseBack, resolveAccuseStart, resolveCaseQuestion } from "./resolve-accuse.ts";
import { resolveMove } from "./resolve-move.ts";
import { resolveGraphLine, resolveGraphSearch, resolveGraphTalk } from "./resolve-clue-graph.ts";
import { resolveEndTalk } from "./resolve-talk.ts";
import type { ActionOutcome, PlannedAction, TurnGame, TurnRuntime } from "./types.ts";

export interface TurnOptions {
  req: Request;
  request_id: string;
  logger: LogWriter;
  /** How the narrator is built from the session's AI profile. */
  createProvider?: (profile: EngineAIProfile) => AIProvider;
}

function defaultProvider(profile: EngineAIProfile): AIProvider {
  return createAIProviderFromProfile(profile, { apiKey: profile.api_key });
}

/** What the line means here: the places, and everyone with where they stand. */
export function grammarStateOf(session: GameSessionRow, blueprint: PlayableCase): GrammarState {
  return {
    mode: session.mode,
    outcome: session.outcome,
    location: session.current_location_id,
    locations: blueprint.world.locations.map((location) => ({ id: location.id, name: location.name })),
    characters: blueprint.world.characters.map((character) => ({
      id: character.id,
      first_name: character.first_name,
      location_name: character.location_id,
    })),
  };
}

/**
 * Check a selection against the live scene, and give the turn the line it
 * stands for: what the transcript shows, and the action it plays. `spots` are
 * the spots the player can see here.
 */
function choiceLine(choice: TurnChoice, state: GrammarState, spots: string[]): { input: string; meaning: Interpretation } {
  const chosen = (input: string, action: GameAction) => ({ input, meaning: { kind: "action" as const, action } });
  if (choice.type === "move") {
    const place = state.locations.find(({ id }) => id === choice.destination && id !== state.location);
    if (place) return chosen(`move to ${place.name}`, choice);
    throw new RequestRejectedError(400, "That destination is no longer available.", "invalid_destination");
  }
  if (choice.type === "search") {
    if (choice.spot === null) return chosen("look around", { type: "search", query: null });
    if (spots.includes(choice.spot)) return chosen(`search ${choice.spot}`, { type: "search", query: choice.spot });
    throw new RequestRejectedError(400, "That spot cannot be searched here.", "invalid_spot");
  }

  const person = state.characters.find(({ id, location_name }) => id === choice.character_id && location_name === state.location);
  if (person) return chosen(`talk to ${person.first_name}`, choice);
  throw new RequestRejectedError(400, "That person is no longer here.", "invalid_character");
}

/** The answer to a line that plays nothing, or null for an action. */
export function answerWithoutPlaying(meaning: Interpretation): GameTurnResponse | null {
  switch (meaning.kind) {
    case "refused":
      return { kind: "refused", reason: meaning.reason, hint: meaning.hint };
    case "view":
      return {
        kind: "view",
        view: meaning.view,
        section: meaning.section,
        note: meaning.view === "help" ? HELP_NOTE : null,
      };
    case "quit":
      return { kind: "quit" };
    case "action":
    case "set_age":
      return null;
  }
}

/**
 * The history is read before the session. The save expects the sequence after
 * the last event read here, so a turn saved after that read, before or after
 * the session is read, makes this one's save conflict rather than land on a
 * stale session. One saved between the two reads conflicts here, before the
 * clue graph, which checks the session against its history, finds them
 * disagreeing. The narrator is shown the events the game master took part
 * in; the sequence counts every saved one.
 */
async function loadGame(ctx: EngineContext, gameId: string, logger: LogWriter): Promise<TurnGame> {
  const history = await ctx.events.listBySession(gameId);
  const session = await ctx.sessions.getById(gameId);
  if (!session) throw new RequestRejectedError(404, "Game session not found", "session_not_found");
  const nextSequence = nextSequenceAfter(history);
  if ((await ctx.events.nextSequence(gameId)) !== nextSequence) throw new SaveConflictError(gameId, nextSequence);
  const blueprint = await sessionCase(ctx.content, session, logger);
  if (!blueprint) throw new RequestRejectedError(500, "Blueprint missing", "blueprint_missing");
  return {
    game_id: gameId,
    session,
    blueprint,
    reading_age: await requestReadingAge(ctx.profile),
    recorded_age: lastRecordedAge(history),
    history: playedEvents(history),
    next_sequence: nextSequence,
  };
}

async function loadProvider(ctx: EngineContext, session: GameSessionRow, options: TurnOptions): Promise<AIProvider> {
  let profile: EngineAIProfile | null;
  try {
    profile = await ctx.aiProfiles.getById(session.ai_profile_id);
  } catch (error) {
    // The AI the game resolves to is missing or broken. Nothing narrates in its place.
    if (error instanceof AIConfigError) throw new RequestRejectedError(500, error.message, "ai_unavailable");
    throw error;
  }
  if (!profile) throw new RequestRejectedError(500, "AI profile not found", "ai_profile_missing");
  return (options.createProvider ?? defaultProvider)(profile);
}

function resolveAction(game: TurnGame, runtime: TurnRuntime, action: PlannedAction, input: string): Promise<ActionOutcome> {
  // Talk and search play from the case's graph (`resolve-clue-graph.ts`).
  switch (action.kind) {
    case "move":
      return resolveMove(game, runtime, action.destination);
    case "search":
      return resolveGraphSearch(game, runtime, action.query);
    case "talk":
      return resolveGraphTalk(game, runtime, action.character_id);
    case "ask":
      return resolveGraphLine(game, runtime, action);
    case "end_talk":
      return resolveEndTalk(game, runtime, action.character_id);
    case "accuse_start":
      return resolveAccuseStart(game, runtime);
    case "accuse_back":
      return resolveAccuseBack(game, runtime, input);
    case "accusation":
      return resolveAccusation(game, runtime, action.reasoning);
    case "case_question":
      return resolveCaseQuestion(game, runtime, action.question);
  }
}

function logSaved(runtime: TurnRuntime, effect: TurnEffect): void {
  for (const planned of effect.events) {
    logNarrationEventSaved({ ...planned.record, logger: runtime.logger }, planned.sequence);
  }
}

/**
 * Answers a line that plays nothing. A refusal and `help` are saved first, with
 * the session left as it was, so a game opened later shows them.
 */
async function answerAndKeep(
  ctx: EngineContext,
  game: TurnGame,
  input: string,
  answer: GameTurnResponse,
  options: TurnOptions,
): Promise<GameTurnResponse> {
  const event = noTurnEvent(input, answer);
  if (!event) return answer;

  await ctx.sessions.saveTurn({
    game_id: game.game_id,
    expected_sequence: game.next_sequence,
    request_id: options.request_id,
    events: [event],
  });
  logNarrationEventSaved(
    {
      session_id: game.game_id,
      event_type: event.event_type,
      actor: event.actor,
      narration_parts: event.narration_parts,
      logger: options.logger,
    },
    game.next_sequence,
  );
  return answer;
}

/** An event the turn saved, as the answer shows it. */
interface SavedEvent {
  sequence: number;
  event: SaveEvent;
}

function savedEventView(sequence: number, event: SaveEvent) {
  return {
    sequence,
    event_type: event.event_type,
    payload: event.payload ? clientPayload(event.payload) : event.payload,
    narration_parts: event.narration_parts,
  };
}

function logAgeChangeSaved(game: TurnGame, saved: SavedEvent, options: TurnOptions): void {
  logNarrationEventSaved(
    {
      session_id: game.game_id,
      event_type: saved.event.event_type,
      actor: saved.event.actor,
      narration_parts: saved.event.narration_parts,
      logger: options.logger,
    },
    saved.sequence,
  );
}

/**
 * `age <n>`: sets the profile's age, which every game of the profile reads on
 * its next request, and saves the `age_change` when this game's last recorded
 * age differs. A repeated age saves nothing.
 */
async function setReadingAge(
  ctx: EngineContext,
  game: TurnGame,
  age: number,
  options: TurnOptions,
): Promise<TurnAgeResponse> {
  // The profile first: a failed save leaves the next request to record the change.
  await ctx.profile.setReadingAge(age);

  const change = ageChange(game.recorded_age, age);
  if (!change) return { kind: "age", reading_age: age, event: null };

  const saved = { sequence: game.next_sequence, event: change };
  await ctx.sessions.saveTurn({
    game_id: game.game_id,
    expected_sequence: saved.sequence,
    request_id: options.request_id,
    events: [change],
  });
  logAgeChangeSaved(game, saved, options);
  return { kind: "age", reading_age: age, event: savedEventView(saved.sequence, change) };
}

function answerFromSave(
  game: TurnGame,
  outcome: ActionOutcome,
  effect: TurnEffect,
  ageLine: SavedEvent | null,
): TurnPlayedResponse {
  // Revisit held clues too: a turn can retract or link an older clue.
  const graph = game.blueprint.clue_graph;
  const marks = notebookMarks(graph, [...game.history, ...effect.events.map(({ event }) => ({ payload: event.payload }))]);
  return {
    kind: "turn",
    events: [...(ageLine ? [ageLine] : []), ...effect.events].map(({ sequence, event }) => savedEventView(sequence, event)),
    state: effect.state,
    revealed_clues: markClues(graph, outcome.revealed_clues, marks),
    leads: marks.leads,
    search_spots: marks.search_spots,
    taken_back: marks.taken_back,
    clue_links: marks.clue_links,
    clue_link_completed: completesNotebookLink(outcome.revealed_clues, marks.clue_links),
    result: outcome.result,
  };
}

/**
 * Plays one typed line. Throws `RequestRejectedError` for a game it cannot
 * play, `BadRequestError` for an action the mode does not allow,
 * `RetriableAIError` when the narrator fails, and `SaveConflictError` when
 * another turn for the game was saved first. Nothing is written unless it
 * returns a `turn`, a `refused` or a `view` of `help`; the last two leave the
 * session as it was.
 */
export async function playTurn(
  ctx: EngineContext,
  request: GameTurnRequest,
  options: TurnOptions,
): Promise<GameTurnResponse> {
  const game = await loadGame(ctx, request.game_id, options.logger);
  const { session } = game;

  const state = grammarStateOf(session, game.blueprint);
  const graph = game.blueprint.clue_graph;
  const { input, meaning } = typeof request.input === "string"
    ? { input: request.input.trim(), meaning: interpretLine(request.input.trim(), state) }
    : choiceLine(request.input, state, visibleSpots(graph, playOf(graph, game.history), state.location));
  if (meaning.kind === "set_age") return setReadingAge(ctx, game, meaning.age, options);
  if (meaning.kind !== "action") return answerAndKeep(ctx, game, input, answerWithoutPlaying(meaning)!, options);

  const action = planAction(meaning.action, session);
  const runtime: TurnRuntime = {
    req: options.req,
    request_id: options.request_id,
    game_id: request.game_id,
    provider: await loadProvider(ctx, session, options),
    logger: options.logger,
  };

  const outcome = await resolveAction(game, runtime, action, input);
  const tally = countAction(session.action_count, outcome.counts_action);

  // A change of age since the game last recorded one is saved before the narration.
  const change = ageChange(game.recorded_age, game.reading_age);
  const ageLine = change ? { sequence: game.next_sequence, event: change } : null;
  const expectedSequence = game.next_sequence + (ageLine ? 1 : 0);
  const effect = turnEffect({
    game_id: request.game_id,
    session,
    history: game.history,
    outcome,
    tally,
    input,
    reading_age: game.reading_age,
    expected_sequence: expectedSequence,
    now: new Date().toISOString(),
  });

  await ctx.sessions.saveTurn({
    game_id: request.game_id,
    expected_sequence: game.next_sequence,
    request_id: options.request_id,
    patch: effect.patch,
    events: [...(change ? [change] : []), ...effect.events.map((planned) => planned.event)],
  });
  if (ageLine) logAgeChangeSaved(game, ageLine, options);
  logSaved(runtime, effect);

  return answerFromSave(game, outcome, effect, ageLine);
}
