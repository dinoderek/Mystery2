// The accusation (`docs/game.md`, "The accusation"): a dialogue the judge
// leads and decides. The narrator sets the scene, or a line typed with
// `accuse` is the first. The judge answers every line: it asks who or why,
// probes, doubts, and rules (`clue-graph/accusation.ts`). A ruling of not
// proven, or `back` once the judge has started probing, spends one accusation;
// a win, or spending the last, ends the case. After a win, each line is a
// question about the case, answered from the truth.

import {
  parseAccusationStartOutput,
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
  hasProbed,
  isLastAccusation,
  isProbing,
} from "../accusations.ts";
import { accusationSoFar, judgeLineParser, type AccusationRecord } from "../clue-graph/accusation.ts";
import { createNarrationPart } from "../narration.ts";
import { buildRoleRequest } from "../role-request.ts";
import type { GameMode } from "../state-machine.ts";
import { NARRATOR_SPEAKER, SYSTEM_SPEAKER } from "../speaker.ts";
import { askRole } from "./narrator.ts";
import type { ActionOutcome, ActionEvent, TurnGame, TurnRuntime } from "./types.ts";

/** The session as the narrator sees it once the accusation is under way. */
function accusing(game: TurnGame) {
  return { ...game.session, mode: "accuse" as const, current_talk_character_id: null };
}

/** The rule, told on the scene a player opens with `accuse`, where `back` is free. */
function ruleLine(game: TurnGame) {
  return createNarrationPart(accusationRuleLine(accusationsLeft(game.history), { opening: true }), SYSTEM_SPEAKER);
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
    counts_action: false,
    resulting_mode: "accuse",
    patch: { current_talk_character_id: null },
    revealed_clues: [],
    result: null,
  };
}

/** What the player reads on `back` before anything was judged: the engine's line, not the narrator's. */
export const BACK_LINE = "You put the accusation aside and go back to investigating. Nothing is spent.";

/** What the player reads on `back` once the judge has started probing, with accusations left. */
export function spentBackLine(left: number): string {
  return `You put the accusation aside and go back to investigating. That accusation is used up: you have ${left === 1 ? "1 accusation" : `${left} accusations`} left.`;
}

/**
 * `back` out of the accusation. Before the judge has started probing nothing
 * is spent. After, the accusation closes unproven and spends one; on the last,
 * that ends the case, and the narrator tells the closing scene.
 */
export async function resolveAccuseBack(game: TurnGame, runtime: TurnRuntime, input: string): Promise<ActionOutcome> {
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
    counts_action: false,
    resulting_mode: "explore",
    patch: { current_talk_character_id: null },
    revealed_clues: [],
    result: null,
  });
  if (!hasProbed(game.history)) return back({}, BACK_LINE);
  if (!isLastAccusation(game.history)) return back({ spent: true }, spentBackLine(accusationsLeft(game.history) - 1));

  // Closing the last accusation unproven loses the case.
  const { accused, cited } = accusationSoFar(game.history);
  const ending = await closingScene(game, runtime, { outcome: "lose", record: { accused, cited }, input, action: "accuse_back" });
  return lineOutcome("lose", false, {
    payload: {
      role: "graph_ending",
      player_reasoning: input,
      // Lost by leaving, not by a ruling: a replay does not play it as a line.
      closed_by: "back",
      judge_result: "lose",
      clue_graph_accusation: { accused, cited },
      speaker: NARRATOR_SPEAKER,
    },
    narration_parts: [createNarrationPart(ending, NARRATOR_SPEAKER)],
    model: runtime.provider.resolvedModel,
  }, "accuse_back");
}

/** The closing scene of a case won or lost, on the line that ended it, saved under `action`. */
interface ClosingScene {
  outcome: "win" | "lose";
  record: AccusationRecord;
  input: string;
  action: string;
}

/** The closing scene's narration: the answer explained on a win, nothing of it on a loss. */
async function closingScene(
  game: TurnGame,
  runtime: TurnRuntime,
  { outcome, record, input, action }: ClosingScene,
): Promise<string> {
  const { prompt, context } = await buildRoleRequest({
    role: "graph_ending",
    outcome,
    cited: record.cited,
    game_id: game.game_id,
    session: accusing(game),
    blueprint: game.blueprint,
    reading_age: game.reading_age,
    player_input: input,
    conversation_history: game.history,
  });
  const output = await askRole(runtime, action, { role: "graph_ending", prompt, context, parse: parseGraphEndingOutput });
  return output.narration;
}

/** How the game goes on after a line: ended; still in the accusation while it is open; else back to exploring. */
function afterLine(result: "win" | "lose" | null, spent: boolean): GameMode {
  if (result) return "ended";
  return spent ? "explore" : "accuse";
}

/**
 * One line, as saved: a line that leaves the case unproven is
 * `accuse_failed`, with whether its ruling spent the accusation; a win or a
 * loss is `accuse_resolved`.
 */
function lineOutcome(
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
      payload: result ? event.payload : { spent, ...event.payload },
      action,
      mode: "accuse",
    },
    counts_action: false,
    resulting_mode: afterLine(result, spent),
    patch: { outcome: result, current_talk_character_id: null },
    revealed_clues: [],
    result,
  };
}

/**
 * One line of the accusation (`clue-graph/accusation.ts`): the judge reads the
 * whole case and the conversation and answers, and the engine checks its
 * answer before it counts. A ruling of proven that the case does not bear out,
 * or no ruling at the turn cap, fails the turn as any invalid output does; a
 * cited clue the player does not hold is dropped. A ruling that ends the case
 * is followed by the closing scene.
 */
export async function resolveAccusation(game: TurnGame, runtime: TurnRuntime, reasoning: string): Promise<ActionOutcome> {
  const { prompt, context } = await buildRoleRequest({
    role: "graph_judge",
    game_id: game.game_id,
    session: accusing(game),
    blueprint: game.blueprint,
    reading_age: game.reading_age,
    player_input: reasoning,
    conversation_history: game.history,
  });
  const judged = await askRole(runtime, "accuse_reasoning", {
    role: "graph_judge",
    prompt,
    context,
    parse: judgeLineParser(game.blueprint.clue_graph, game.history),
  });
  // A clue the player does not hold cannot be cited: it is dropped, as a restated reveal is.
  if (judged.notHeld.length > 0) {
    runtime.logger.log("accusation.cited_not_held", { game_id: game.game_id, clue_ids: judged.notHeld });
  }
  const { saved, result, spent, output } = judged;
  const narration = [createNarrationPart(output.narration, NARRATOR_SPEAKER)];
  if (result) {
    const ending = await closingScene(game, runtime, { outcome: result, record: saved, input: reasoning, action: "accuse_reasoning" });
    narration.push(createNarrationPart(ending, NARRATOR_SPEAKER));
  } else if (spent) {
    narration.push(createNarrationPart(accusationSpentLine(accusationsLeft(game.history) - 1), SYSTEM_SPEAKER));
  } else {
    const backSpends = hasProbed(game.history) || isProbing(saved.move);
    narration.push(createNarrationPart(accusationRuleLine(accusationsLeft(game.history), { backSpends }), SYSTEM_SPEAKER));
  }

  return lineOutcome(result, spent, {
    payload: {
      role: result ? "graph_ending" : "graph_judge",
      player_reasoning: reasoning,
      judge_result: result ?? "continue",
      clue_graph_accusation: saved,
      speaker: NARRATOR_SPEAKER,
    },
    narration_parts: narration,
    model: runtime.provider.resolvedModel,
  });
}

/** A question about a solved case: it counts as no action and the case stays over. */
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
    counts_action: false,
    resulting_mode: "ended",
    patch: {},
    revealed_clues: [],
    result: null,
  };
}
