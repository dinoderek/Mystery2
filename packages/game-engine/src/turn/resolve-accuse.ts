// The accusation (`docs/game.md`, "The accusation"): a conversation with the
// judge. The narrator sets the scene, or a line typed with `accuse` is its
// first round; every line in it is a round the engine decides on everything
// the conversation has said. A round that does not win leaves the
// conversation open, until `back` or the round limit closes it unproven,
// spending one accusation. A win, or closing the last, ends the case. After a
// win, each line is a question about the case, answered from the truth.

import {
  parseAccusationStartOutput,
  parseGraphAccusationOutput,
  parseGraphCaseQuestionOutput,
  parseGraphEndingOutput,
} from "../ai-contracts.ts";
import {
  ACCUSE_BACK,
  ACCUSE_FAILED,
  ACCUSE_RESOLVED,
  CASE_QUESTION,
  accusationRuleLine,
  accusationSpentLine,
  accusationsLeft,
  isLastAccusation,
  CLARIFY,
  judgedRounds,
  roundsHeard,
} from "../accusations.ts";
import { conversationReport, judgeReport, replyKindOf } from "../clue-graph/accusation.ts";
import { createNarrationPart } from "../narration.ts";
import { buildRoleRequest } from "../role-request.ts";
import type { GameMode } from "../state-machine.ts";
import { NARRATOR_SPEAKER, SYSTEM_SPEAKER } from "../speaker.ts";
import { askRole, rejectOutput } from "./narrator.ts";
import type { ActionOutcome, ActionEvent, TurnGame, TurnRuntime } from "./types.ts";

/** The session as the narrator sees it once the accusation is under way. */
function accusing(game: TurnGame) {
  return { ...game.session, mode: "accuse" as const, current_talk_character_id: null };
}

/** The rule, told on the scene a player opens with `accuse`, where `back` is free. */
function ruleLine(game: TurnGame) {
  return createNarrationPart(accusationRuleLine(accusationsLeft(game.history), false), SYSTEM_SPEAKER);
}

export async function resolveAccuseStart(game: TurnGame, runtime: TurnRuntime): Promise<ActionOutcome> {
  const { prompt, context } = await buildRoleRequest({
    role: "accusation_start",
    game_id: game.game_id,
    session: accusing(game),
    blueprint: game.blueprint,
    reading_age: game.reading_age,
    conversation_history: game.history,
    history_mode: "all",
  });
  const output = await askRole(runtime, "accuse_start", {
    role: "accusation_start",
    prompt,
    context,
    parse: parseAccusationStartOutput,
  });

  return {
    event: {
      event_type: "accuse_start",
      actor: "player",
      payload: { role: "accusation_start", trigger: "player", speaker: NARRATOR_SPEAKER },
      narration_parts: [
        createNarrationPart(output.narration, NARRATOR_SPEAKER),
        ruleLine(game),
      ],
      model: runtime.provider.resolvedModel,
      action: "accuse_start",
      mode: game.session.mode,
    },
    costs_turn: false,
    resulting_mode: "accuse",
    patch: { current_talk_character_id: null },
    revealed_clues: [],
    result: null,
    endgame: null,
  };
}

/** What the player reads on `back` before anything was judged: the engine's line, not the narrator's. */
export const BACK_LINE = "You put the accusation aside and go back to investigating. Nothing is spent.";

/** What the player reads on `back` after a judged round, with accusations left. */
export function spentBackLine(left: number): string {
  return `You put the accusation aside and go back to investigating. That accusation is used up: you have ${left === 1 ? "1 accusation" : `${left} accusations`} left.`;
}

/**
 * `back` out of the accusation. Before any round was judged nothing is spent.
 * After one, the accusation closes unproven and spends one; on the last, that
 * ends the case, and the narrator tells the closing scene.
 */
export async function resolveAccuseBack(game: TurnGame, runtime: TurnRuntime, input: string): Promise<ActionOutcome> {
  const spent = judgedRounds(game.history) > 0;
  const back = (payload: Record<string, unknown>, line: string): ActionOutcome => ({
    event: {
      event_type: ACCUSE_BACK,
      actor: "player",
      payload: { trigger: "player", speaker: SYSTEM_SPEAKER, ...payload },
      narration_parts: [createNarrationPart(line, SYSTEM_SPEAKER)],
      model: null,
      action: "accuse_back",
      mode: "accuse",
    },
    costs_turn: false,
    resulting_mode: "explore",
    patch: { current_talk_character_id: null },
    revealed_clues: [],
    result: null,
    endgame: null,
  });
  if (!spent) return back({}, BACK_LINE);
  if (!isLastAccusation(game.history)) return back({ spent: true }, spentBackLine(accusationsLeft(game.history) - 1));

  // Closing the last accusation unproven loses the case.
  const report = conversationReport(game.history, { accused: null, cited: [] });
  const saved = { ...report, verdict: "lose" as const };
  const { prompt, context } = await buildRoleRequest({
    role: "graph_ending",
    verdict: "lose",
    cited: report.cited,
    game_id: game.game_id,
    session: accusing(game),
    blueprint: game.blueprint,
    reading_age: game.reading_age,
    player_input: input,
    conversation_history: game.history,
  });
  const output = await askRole(runtime, "accuse_back", { role: "graph_ending", prompt, context, parse: parseGraphEndingOutput });
  return judgedOutcome(game, "lose", false, {
    payload: {
      role: "graph_ending",
      player_reasoning: input,
      // Lost by leaving, not by a round: a replay does not play it as one.
      closed_by: "back",
      judge_result: "lose",
      clue_graph_accusation: saved,
      speaker: NARRATOR_SPEAKER,
    },
    narration_parts: [createNarrationPart(output.narration, NARRATOR_SPEAKER)],
    model: runtime.provider.resolvedModel,
  }, "accuse_back");
}

/**
 * How the game goes on after a round: ended; still in the accusation while
 * it is open, or out of turns; else back to exploring.
 */
function afterRound(game: TurnGame, result: "win" | "lose" | null, spent: boolean): GameMode {
  if (result) return "ended";
  if (!spent) return "accuse";
  return game.session.time_remaining === 0 ? "accuse" : "explore";
}

/**
 * One round, as saved: a round that leaves the case unproven is
 * `accuse_failed`, with the kind of reply it gave and whether it closed the
 * accusation; a win or a loss is `accuse_resolved`.
 */
function judgedOutcome(
  game: TurnGame,
  result: "win" | "lose" | null,
  spent: boolean,
  event: Omit<ActionEvent, "event_type" | "actor" | "action" | "mode">,
  action = "accuse_reasoning",
): ActionOutcome {
  return {
    event: {
      ...event,
      event_type: result ? ACCUSE_RESOLVED : ACCUSE_FAILED,
      actor: "system",
      payload: result ? event.payload : { reply_kind: null, spent, ...event.payload },
      action,
      mode: "accuse",
    },
    costs_turn: false,
    resulting_mode: afterRound(game, result, spent),
    patch: { outcome: result, current_talk_character_id: null },
    revealed_clues: [],
    result,
    endgame: null,
  };
}

/** The engine's line after an unproven round: where the accusation stands. */
function roundLine(game: TurnGame, judged: boolean, spent: boolean): string {
  const forced = game.session.time_remaining === 0;
  if (spent) return accusationSpentLine(accusationsLeft(game.history) - 1, forced);
  const rounds = { heard: roundsHeard(game.history) + 1, judged: judgedRounds(game.history) + (judged ? 1 : 0) };
  return accusationRuleLine(accusationsLeft(game.history), forced, rounds);
}

/**
 * One round of the accusation (`clue-graph/accusation.ts`): the narrator
 * reports who this line names and what it cites, the engine decides on the
 * whole conversation, and the narrator words it as the judge, given only what
 * the investigator holds, or as the closing scene. A report naming someone the
 * case does not hold fails the turn; a cited clue the player does not hold is
 * dropped.
 */
export async function resolveAccusation(game: TurnGame, runtime: TurnRuntime, reasoning: string): Promise<ActionOutcome> {
  const session = accusing(game);
  const judge = await buildRoleRequest({
    role: "graph_accusation",
    game_id: game.game_id,
    session,
    blueprint: game.blueprint,
    reading_age: game.reading_age,
    player_input: reasoning,
    conversation_history: game.history,
  });
  const report = await askRole(runtime, "accuse_reasoning", {
    role: "graph_accusation",
    prompt: judge.prompt,
    context: judge.context,
    parse: parseGraphAccusationOutput,
  });
  const judged = judgeReport(game.blueprint.clue_graph, game.history, report);
  if (!judged) {
    rejectOutput(runtime, "accuse_reasoning", "Clue-graph accusation named someone the case does not hold", {
      accused: report.accused_character_id,
    });
  }
  // A clue the player does not hold cannot be cited: it is dropped, as a restated reveal is.
  if (judged.notHeld.length > 0) {
    runtime.logger.log("accusation.cited_not_held", { game_id: game.game_id, clue_ids: judged.notHeld });
  }
  const { saved, result, spent, reply, parse } = judged;
  const { prompt, context } = await buildRoleRequest({
    ...reply,
    game_id: game.game_id,
    session,
    blueprint: game.blueprint,
    reading_age: game.reading_age,
    player_input: reasoning,
    conversation_history: game.history,
  });
  const output = await askRole(runtime, "accuse_reasoning", { role: reply.role, prompt, context, parse });
  const replyKind = result ? null : replyKindOf(context);
  const narration = [createNarrationPart(output.narration, NARRATOR_SPEAKER)];
  if (!result) narration.push(createNarrationPart(roundLine(game, replyKind !== CLARIFY, spent), SYSTEM_SPEAKER));

  return judgedOutcome(game, result, spent, {
    payload: {
      role: reply.role,
      player_reasoning: reasoning,
      judge_result: result ?? "continue",
      clue_graph_accusation: saved,
      ...(result ? {} : { reply_kind: replyKind }),
      speaker: NARRATOR_SPEAKER,
    },
    narration_parts: narration,
    model: runtime.provider.resolvedModel,
  });
}

/** A question about a solved case: it costs nothing and the case stays over. */
export async function resolveCaseQuestion(game: TurnGame, runtime: TurnRuntime, question: string): Promise<ActionOutcome> {
  const { prompt, context } = await buildRoleRequest({
    role: "graph_case_question",
    game_id: game.game_id,
    session: game.session,
    blueprint: game.blueprint,
    reading_age: game.reading_age,
    player_input: question,
    conversation_history: game.history,
  });
  const output = await askRole(runtime, CASE_QUESTION, {
    role: "graph_case_question",
    prompt,
    context,
    parse: parseGraphCaseQuestionOutput,
  });

  return {
    event: {
      event_type: CASE_QUESTION,
      actor: "player",
      payload: { role: "graph_case_question", player_input: question, speaker: NARRATOR_SPEAKER },
      narration_parts: [createNarrationPart(output.narration, NARRATOR_SPEAKER)],
      model: runtime.provider.resolvedModel,
      action: CASE_QUESTION,
      mode: "ended",
    },
    costs_turn: false,
    resulting_mode: "ended",
    patch: {},
    revealed_clues: [],
    result: null,
    endgame: null,
  };
}
