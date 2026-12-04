// A clue-graph case's talk and search turns (`docs/clue-graph.md`). The engine
// interprets free text, applies the graph rules, and hands the narrator the
// decided facts. A missing clue in narration fails before saving.
// Each turn that counts saves its `ClueGraphEvent`, lines included, in
// `payload.clue_graph`, the record the play is folded from.

import type { RevealedClue } from "../../../shared/src/mystery-api-contracts.ts";
import type { ClueGraphCase } from "../../../shared/src/clue-graph-schema.ts";
import type { AIContext } from "../ai-context.ts";
import { parseClueIntentOutput, parseClueSceneOutput } from "../ai-contracts.ts";
import { playOf } from "../clue-graph/history.ts";
import { acceptLore, type LoreEntry, type SavedLie, type TalkLie } from "../clue-graph/lore.ts";
import { spotsToSearchLine } from "../clue-graph/narrator-context.ts";
import { notebookLine } from "../clue-graph/notebook-view.ts";
import {
  applyEvent,
  lineOf,
  type ClueGraphEvent,
  type ClueGraphPlay,
  type ClueGraphStep,
} from "../clue-graph/play.ts";
import { buildClueScene, CLUE_INTENT_PROMPT, clueIntent, invalidIntent } from "../clue-graph/resolve-intent.ts";
import { narrationSays } from "../clue-graph/spoken.ts";
import { hasSomethingToHide } from "../clue-graph/talk-state.ts";
import { RequestRejectedError } from "../errors.ts";
import { createNarrationPart } from "../narration.ts";
import { buildRoleRequest } from "../role-request.ts";
import { createCharacterSpeaker, NARRATOR_SPEAKER, SYSTEM_SPEAKER } from "../speaker.ts";
import { askRole, rejectOutput } from "./narrator.ts";
import type { ActionOutcome, TurnGame, TurnRuntime } from "./types.ts";

function graphOf(game: TurnGame): ClueGraphCase {
  return game.blueprint.clue_graph;
}

/** The notebook records of the clues a turn brought out, each as its saved line. */
function recordsFor(game: TurnGame, step: ClueGraphStep): RevealedClue[] {
  const graph = graphOf(game);
  const at = new Date().toISOString();
  return step.revealed.map((id) => {
    const clue = graph.clues[id];
    const origin =
      clue.kind === "evidence"
        ? { kind: "location" as const, location_id: clue.source.location, location_name: graph.locations[clue.source.location].name }
        : { kind: "character" as const, character_id: clue.source.character, character_name: graph.characters[clue.source.character].name };
    return {
      id,
      text: lineOf(graph, step.play, id),
      source: clue.kind === "evidence" ? ("search" as const) : ("talk" as const),
      origin,
      discovered_at: at,
      off_script: false,
    };
  });
}

/** Record the case's wording for every clue newly revealed by this event. */
function withNotebook<E extends Exclude<ClueGraphEvent, { type: "move" }>>(
  graph: ClueGraphCase,
  play: ClueGraphPlay,
  event: E,
): { event: E; step: ClueGraphStep } {
  const step = applyEvent(graph, play, event);
  if (step.revealed.length === 0) return { event, step };

  const notebook = Object.fromEntries(step.revealed.map((id) => [id, notebookLine(graph, id)]));
  step.play.lines = { ...step.play.lines, ...notebook };
  return { event: { ...event, notebook }, step };
}

function requireSpokenClues(
  graph: ClueGraphCase,
  runtime: TurnRuntime,
  action: string,
  narration: string,
  revealed: string[],
): void {
  const unsaid = revealed.filter((id) => !narrationSays(narration, graph.clues[id].fact));
  if (unsaid.length > 0) {
    rejectOutput(runtime, action, "Clue-graph narration never says a clue the turn brings out", {
      unsaid_clue_ids: unsaid,
    });
  }
}

/**
 * The lore a turn saves, as `payload.lore` (none when it keeps nothing). An
 * entry the case cannot place, or over the caps, is dropped, never fatal, and
 * the turn's drops are logged once.
 */
function loreField(
  game: TurnGame,
  runtime: TurnRuntime,
  turn: { action: string; location_id: string; character_id?: string },
  lore: LoreEntry[],
): { lore?: LoreEntry[] } {
  const { kept, dropped } = acceptLore(graphOf(game), lore);
  if (dropped.length > 0) {
    runtime.logger.log("lore.dropped", { game_id: game.game_id, ...turn, dropped });
  }
  return kept.length > 0 ? { lore: kept } : {};
}

/**
 * The new lies a talk line saves, as `payload.lies` (none when it keeps none),
 * to be handed back to the character's later lines as untrue (`liesOf`). A lie
 * is the character's only when they have something to hide (`may`): one told
 * by a character with nothing to hide, or on a greeting, fails the turn,
 * unsaved, so the player never reads it. A lie the narration never says is
 * dropped, with one log line, so nobody holds to what the player never heard.
 */
function liesField(
  game: TurnGame,
  runtime: TurnRuntime,
  turn: { action: string; character_id: string; may: boolean; narration: string },
  lies: TalkLie[],
): { lies?: SavedLie[] } {
  if (lies.length === 0) return {};
  const { action, character_id, may, narration } = turn;
  if (!may) {
    rejectOutput(runtime, action, "Clue-graph character told a lie with nothing to hide", { character_id, lies });
  }
  const unsaid = lies.filter((lie) => !narrationSays(narration, lie.says));
  if (unsaid.length > 0) {
    runtime.logger.log("lies.unsaid", { game_id: game.game_id, action, character_id, lies: unsaid });
  }
  const kept = lies.filter((lie) => !unsaid.includes(lie));
  return kept.length > 0 ? { lies: kept.map((lie) => ({ character: character_id, says: lie.says, why: lie.why })) } : {};
}

function discoveredAfter(game: TurnGame, kept: string[]): string[] {
  return [...new Set([...game.session.discovered_clues, ...kept])];
}

async function playClueTurn(game: TurnGame, runtime: TurnRuntime, action: string, play: ClueGraphPlay, context: AIContext) {
  const pending = clueIntent(context, game.history);
  const intent = pending
    ? await askRole(runtime, action, { role: "graph_intent", prompt: CLUE_INTENT_PROMPT, context: pending, parse: parseClueIntentOutput })
    : { input_understood: true, matched: [], opened: [] };
  if (pending && invalidIntent(pending, intent)) {
    rejectOutput(runtime, action, "Clue-graph intent matched options the turn did not offer", { matched: intent.matched });
  }
  const graph = graphOf(game);
  const scene = buildClueScene(graph, play, context, intent, game.reading_age);
  if (scene.rejected.length > 0) {
    rejectOutput(runtime, action, "Clue-graph turn tried to reveal a clue the engine refuses", { clue_ids: scene.rejected });
  }
  const accepted = scene.event ? withNotebook(graph, play, scene.event) : null;
  const output = await askRole(runtime, action, { ...scene.request, parse: parseClueSceneOutput });
  requireSpokenClues(graph, runtime, action, output.narration, scene.revealed);
  return { accepted, output, understood: intent.input_understood };
}

export async function resolveGraphTalk(game: TurnGame, runtime: TurnRuntime, characterId: string): Promise<ActionOutcome> {
  const { session } = game;
  const graph = graphOf(game);
  const character = game.blueprint.world.characters.find(
    (entry) => entry.id === characterId && entry.location_id === session.current_location_id,
  );
  if (!character) {
    throw new RequestRejectedError(400, `Character ${characterId} not found in current location`, "character_not_found_in_location");
  }
  const play = playOf(graph, game.history);

  const { context } = await buildRoleRequest({
    role: "graph_talk",
    game_id: game.game_id,
    session,
    blueprint: game.blueprint,
    reading_age: game.reading_age,
    character_id: character.id,
    location_id: session.current_location_id,
    player_input: null,
    conversation_history: game.history,
  });
  const { accepted, output } = await playClueTurn(game, runtime, "talk", play, context);
  if (!accepted) throw new Error("A greeting must always produce a clue-graph turn");
  const { event, step } = accepted;
  const kept = step.revealed;
  const lies = liesField(game, runtime, { action: "talk", character_id: character.id, may: false, narration: output.narration }, output.lies);
  const portrait = character.portrait_image_id ?? null;

  return {
    event: {
      event_type: "talk",
      actor: "system",
      payload: {
        role: "graph_talk",
        character_id: character.id,
        character_name: character.first_name,
        location_id: session.current_location_id,
        character_portrait_image_id: portrait,
        speaker: NARRATOR_SPEAKER,
        revealed_clue_ids: kept,
        clue_graph: event,
        ...loreField(game, runtime, { action: "talk", location_id: session.current_location_id, character_id: character.id }, output.lore),
        ...lies,
      },
      narration_parts: [createNarrationPart(output.narration, NARRATOR_SPEAKER, portrait)],
      model: runtime.provider.resolvedModel,
      action: "talk",
      mode: session.mode,
    },
    counts_action: true,
    resulting_mode: "talk",
    patch: { current_talk_character_id: character.id, discovered_clues: discoveredAfter(game, kept) },
    revealed_clues: recordsFor(game, step),
    result: null,
  };
}

export async function resolveGraphLine(
  game: TurnGame,
  runtime: TurnRuntime,
  ask: { character_id: string; question: string },
): Promise<ActionOutcome> {
  const { session } = game;
  const graph = graphOf(game);
  const character = game.blueprint.world.characters.find((entry) => entry.id === ask.character_id);
  if (!character) throw new RequestRejectedError(500, "Character missing in blueprint", "character_missing_in_blueprint");
  const speaker = createCharacterSpeaker(character.first_name);
  const play = playOf(graph, game.history);

  const { context } = await buildRoleRequest({
    role: "graph_talk",
    game_id: game.game_id,
    session,
    blueprint: game.blueprint,
    reading_age: game.reading_age,
    character_id: character.id,
    location_id: session.current_location_id,
    player_input: ask.question,
    conversation_history: game.history,
  });
  const { accepted, output, understood } = await playClueTurn(game, runtime, "ask", play, context);
  const event = accepted?.event ?? null;
  const kept = accepted?.step.revealed ?? [];
  const may = hasSomethingToHide(graph, play, character.id);
  const lies = liesField(game, runtime, { action: "ask", character_id: character.id, may: may && understood, narration: output.narration }, output.lies);

  return {
    event: {
      event_type: "ask",
      actor: "system",
      payload: {
        role: "graph_talk",
        character_id: character.id,
        character_name: character.first_name,
        location_id: session.current_location_id,
        player_input: ask.question,
        character_portrait_image_id: character.portrait_image_id ?? null,
        speaker,
        revealed_clue_ids: kept,
        input_understood: understood,
        ...(event ? { clue_graph: event } : {}),
        ...loreField(game, runtime, { action: "ask", location_id: session.current_location_id, character_id: character.id }, output.lore),
        ...lies,
      },
      narration_parts: [createNarrationPart(output.narration, speaker, null)],
      model: runtime.provider.resolvedModel,
      action: "ask",
      mode: session.mode,
    },
    counts_action: false,
    resulting_mode: "talk",
    patch: { discovered_clues: discoveredAfter(game, kept) },
    revealed_clues: accepted ? recordsFor(game, accepted.step) : [],
    result: null,
  };
}

export async function resolveGraphSearch(game: TurnGame, runtime: TurnRuntime, query: string | null): Promise<ActionOutcome> {
  const { session, blueprint } = game;
  const graph = graphOf(game);
  const play = playOf(graph, game.history);
  if (play.at !== session.current_location_id) throw new Error("Clue-graph play disagrees with the session's location");
  const place = graph.locations[play.at];

  const { context } = await buildRoleRequest({
    role: "graph_search",
    game_id: game.game_id,
    session,
    blueprint,
    reading_age: game.reading_age,
    location_id: play.at,
    search_query: query,
    conversation_history: game.history,
  });
  const { accepted, output, understood } = await playClueTurn(game, runtime, "search", play, context);
  const event = accepted?.event ?? null;
  const kept = accepted?.step.revealed ?? [];
  const clueId = kept[0] ?? null;
  const spotsLine = spotsToSearchLine(graph, accepted?.step.play ?? play, event?.type === "search" ? event.spot : undefined);

  return {
    event: {
      event_type: "search",
      actor: "system",
      payload: {
        role: "search",
        location_id: play.at,
        location_name: place.name,
        search_query: query,
        revealed_clue_id: clueId,
        revealed_clue_text: clueId ? lineOf(graph, accepted!.step.play, clueId) : null,
        revealed_clue_ids: kept,
        revealed_off_script: [],
        counts_action: event !== null,
        input_understood: understood,
        speaker: NARRATOR_SPEAKER,
        ...(event ? { clue_graph: event } : {}),
        ...loreField(game, runtime, { action: "search", location_id: play.at }, output.lore),
      },
      narration_parts: [
        createNarrationPart(output.narration, NARRATOR_SPEAKER),
        ...(spotsLine ? [createNarrationPart(spotsLine, SYSTEM_SPEAKER)] : []),
      ],
      model: runtime.provider.resolvedModel,
      action: "search",
      mode: session.mode,
    },
    counts_action: event !== null,
    resulting_mode: session.mode,
    patch: { current_talk_character_id: null, discovered_clues: discoveredAfter(game, kept) },
    revealed_clues: accepted ? recordsFor(game, accepted.step) : [],
    result: null,
  };
}
