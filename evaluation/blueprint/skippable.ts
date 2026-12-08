/**
 * Confirming the clues the soundness judge (`cg_soundness`) says a route to
 * the culprit could drop, with the game's own accusation judge. For each
 * (route, clue) its answer flags, `graph_judge` (built and settled by the
 * engine, as `replayGraphAccusation` in `evaluation/runtime/lib/replay-cli.ts`
 * runs it) rules on an investigator who holds exactly the route's other clues,
 * accuses the culprit and argues from their facts, on the accusation's last
 * turn, where it must rule. `proven` confirms the clue skippable on that
 * route; `not_proven` does not.
 *
 * The play is folded by the engine from events, so the notebook, what it
 * clears and the judge's guards are the game's. A route names no way to its
 * clues, and reaching them can need clues it does not name, so the play is
 * folded on a copy of the case that changes only how clues are reached: every
 * statement is asked for, every tell seen on a subject, every hidden spot
 * visible and every clue not held out of a search's reach. One search per
 * spot and one asked line per person then hold exactly those clues. Nothing
 * the accusation judge reads changes; `foldedCase` checks that.
 */

import { MIN_READING_AGE } from "../../packages/shared/src/age-profile.ts";
import { buildClueGraphWorld } from "../../packages/shared/src/clue-graph-case.ts";
import type { ClueGraphCase } from "../../packages/shared/src/clue-graph-schema.ts";
import { ACCUSATIONS, ACCUSE_FAILED, JUDGE_TURNS, accusationRuleLine, accusationsLeft } from "../../packages/game-engine/src/accusations.ts";
import type { ConversationFragment } from "../../packages/game-engine/src/ai-context.ts";
import { roleOutputJsonSchema, type Ruling } from "../../packages/game-engine/src/ai-contracts.ts";
import { culpritOf, judgeContext, judgeLineParser, type JudgedLine } from "../../packages/game-engine/src/clue-graph/accusation.ts";
import { applyEvent, startPlay, type ClueGraphEvent, type ClueGraphPlay } from "../../packages/game-engine/src/clue-graph/play.ts";
import type { ResolvedBinding } from "../core/config.ts";
import { UsageLimitError } from "../core/errors.ts";
import { mapPool } from "../core/pool.ts";
import type { ModelCall } from "../core/result.ts";
import { runModel, type CallMemo } from "../core/runner.ts";
import { buildRoleRequest } from "../runtime/lib/prompt-build.ts";
import { judgeRoutes } from "./routes.ts";

/** One flagged clue put to the accusation judge. */
export interface SkippableCheck {
  route: string;
  clue: string;
  /** The judge's ruling on the route without the clue; null when it was not asked, and `hole` says why. */
  ruling: Ruling | null;
  /** The hole a ruling of not proven names. */
  hole: string | null;
}

export interface Confirmation {
  checks: SkippableCheck[];
  /** The accusation judge's calls, in the checks' order. */
  calls: ModelCall[];
  /** Why the confirmation could not finish; null when every check was answered. */
  error: string | null;
}

export interface ConfirmInput {
  /** The judge whose answer is confirmed: it names the calls' steps. */
  id: string;
  graph: ClueGraphCase;
  /** The soundness judge's answer, past its shape and id checks. */
  answer: Record<string, unknown>;
  binding: ResolvedBinding;
  logDir: string;
  memo?: CallMemo;
}

interface Finding {
  severity: string;
  kind: string;
  ids: string[];
  explanation: string;
}

/** What the soundness judge says of one route. */
interface RouteAnswer {
  route: string;
  skippable: string[];
}

/** Each distinct (route, clue) the answer flags, in its order. */
function flagged(answer: Record<string, unknown>): Array<{ route: string; clue: string }> {
  const seen = new Set<string>();
  return (answer.routes as RouteAnswer[]).flatMap(({ route, skippable }) =>
    skippable.flatMap((clue) => {
      const key = JSON.stringify([route, clue]);
      if (seen.has(key)) return [];
      seen.add(key);
      return [{ route, clue }];
    }),
  );
}

/** The case as the play is folded on: only how clues are reached differs (see the file's header). */
function foldedCase(graph: ClueGraphCase, held: ReadonlySet<string>): ClueGraphCase {
  const folded = structuredClone(graph);
  for (const [id, clue] of Object.entries(folded.clues)) {
    if (clue.kind === "statement") clue.reached = { by: "asked" };
    else if (clue.kind === "tell") clue.reached = { by: "seen", subject: clue.fact };
    else if (!held.has(id)) clue.reached = { by: "opening" };
  }
  for (const location of Object.values(folded.locations)) for (const spot of location.spots) delete spot.revealed_by;
  const reads = (each: ClueGraphCase) => JSON.stringify(judgeContext(each, []).case);
  if (reads(folded) !== reads(graph)) throw new Error("the folded case reads differently to the accusation judge");
  return folded;
}

/** The events that hold `held` on the folded case: a move and a search per spot, then a move, a talk and one line per person. */
function eventsHolding(folded: ClueGraphCase, held: readonly string[]): ClueGraphEvent[] {
  const spots = new Map<string, Set<string | undefined>>();
  const told = new Map<string, { asked: string[]; seen: string[] }>();
  for (const id of held) {
    const clue = folded.clues[id];
    if (clue.kind === "evidence") {
      const at = spots.get(clue.source.location) ?? new Set();
      spots.set(clue.source.location, at.add(clue.source.spot));
      continue;
    }
    const lines = told.get(clue.source.character) ?? { asked: [], seen: [] };
    (clue.kind === "statement" ? lines.asked : lines.seen).push(id);
    told.set(clue.source.character, lines);
  }
  const takesBack = (id: string) => Number((folded.clues[id] as { takes_back?: string[] }).takes_back !== undefined);
  const events: ClueGraphEvent[] = [];
  for (const [location, at] of spots) {
    events.push({ type: "move", location });
    for (const spot of at) events.push(spot === undefined ? { type: "search" } : { type: "search", spot });
  }
  for (const [character, { asked, seen }] of told) {
    events.push(
      { type: "move", location: folded.characters[character].location },
      { type: "talk", character },
      // A statement that takes another back is said after it, as the game tells them.
      { type: "line", character, asked: asked.sort((a, b) => takesBack(a) - takesBack(b)), seen },
    );
  }
  return events;
}

/** One saved turn, as the game stores it; only the accusation's lines are shown to the judge. */
function row(history: ConversationFragment[], fields: Omit<ConversationFragment, "sequence" | "actor">): ConversationFragment {
  return { sequence: history.length + 1, actor: "system", ...fields };
}

/**
 * The game at the accusation's last turn: the investigator holds exactly
 * `held`, opened the accusation, named the culprit and set out each held
 * clue's fact over the earlier lines, which the judge heard out. Each earlier
 * answer is settled by the engine, as `dialogueCase` in
 * `evaluation/runtime/cases/clue-graph/support/play.ts` does.
 */
function accusationAt(graph: ClueGraphCase, held: readonly string[]) {
  const folded = foldedCase(graph, new Set(held));
  let play: ClueGraphPlay = startPlay(folded);
  const history: ConversationFragment[] = [];
  for (const event of eventsHolding(folded, held)) {
    const step = applyEvent(folded, play, event);
    if (step.rejected.length > 0) throw new Error(`the engine dropped ${step.rejected.join(", ")} from ${JSON.stringify(event)}`);
    history.push(row(history, { event_type: event.type === "line" ? "ask" : event.type, narration: "", payload: { clue_graph: event } }));
    play = step.play;
  }
  if (play.held.length !== held.length || held.some((id) => !play.held.includes(id))) {
    throw new Error(`the play holds ${play.held.join(", ") || "nothing"}, not ${held.join(", ")}`);
  }

  const culprit = culpritOf(graph).character;
  const name = graph.characters[culprit].name;
  history.push(
    row(history, {
      event_type: "accuse_start",
      narration: `Everyone gathers round to hear what you have worked out. Who do you think did it, and why?\n\n${accusationRuleLine(ACCUSATIONS, { opening: true })}`,
      payload: { role: "accusation_start", trigger: "player" },
    }),
  );
  // The first line names the culprit; the rest set out the facts, a share each.
  const slots = JUDGE_TURNS - 2;
  const share = Math.ceil(held.length / slots);
  const earlier = [
    { say: `It was ${name}.`, cited: [] as string[] },
    ...Array.from({ length: slots }, (_, index) => {
      const cited = held.slice(index * share, (index + 1) * share);
      return { say: cited.length > 0 ? cited.map((id) => graph.clues[id].fact).join(" ") : "That is all I have.", cited };
    }),
  ];
  for (const { say, cited } of earlier) {
    const answer = { accused_character_id: culprit, cited_clue_ids: cited, move: "clarify", ruling: null, hole: null, narration: "Go on." };
    const judged = judgeLineParser(folded, history)(answer);
    history.push(
      row(history, {
        event_type: ACCUSE_FAILED,
        narration: `Go on.\n\n${accusationRuleLine(accusationsLeft(history))}`,
        payload: { spent: false, role: "graph_judge", player_reasoning: say, judge_result: "continue", clue_graph_accusation: judged.saved },
      }),
    );
  }
  return { folded, play, history, line: `That is my case: it was ${name}.` };
}

interface Checked {
  check: SkippableCheck;
  call: ModelCall | null;
  error: string | null;
}

/** Asks the accusation judge to rule on `route` without `clue`. */
async function check(input: ConfirmInput, route: ReturnType<typeof judgeRoutes>[number], clue: string): Promise<Checked> {
  const asked = (ruling: Ruling | null, hole: string | null) => ({ route: route.route, clue, ruling, hole });
  if (!route.clues.includes(clue)) return { check: asked(null, `route ${route.route} does not name it`), call: null, error: null };
  // The game never holds a clue given in the opening: the judge reads it in the case.
  const held = route.clues.filter((id) => id !== clue && input.graph.clues[id].reached?.by !== "opening");
  if (held.length === 0) {
    return { check: asked("not_proven", "nothing held is left to cite, and the game never rules proven on none"), call: null, error: null };
  }
  const label = `the accusation judge on ${route.route} without ${clue}`;
  try {
    const { folded, play, history, line } = accusationAt(input.graph, held);
    const request = await buildRoleRequest({
      role: "graph_judge",
      game_id: `${input.id}-${route.route}-without-${clue}`,
      blueprint: buildClueGraphWorld(folded),
      reading_age: MIN_READING_AGE,
      session: { mode: "accuse", current_location_id: play.at, current_talk_character_id: null, action_count: play.turns },
      conversation_history: history,
      player_input: line,
    });
    const parse = judgeLineParser(folded, history);
    const outcome = await runModel({
      binding: input.binding,
      step: `judge-${input.id}-accuse-${route.route}-${clue}`,
      systemPrompt: request.system,
      userMessage: request.user,
      logDir: input.logDir,
      memo: input.memo,
      output: "json",
      answerSchema: roleOutputJsonSchema("graph_judge"),
      parse: (answer) => parse(JSON.parse(answer)),
    });
    if (!outcome.ok) return { check: asked(null, null), call: outcome.call, error: `${label} failed: ${outcome.error}` };
    const { saved } = outcome.value as JudgedLine;
    return { check: asked(saved.ruling, saved.hole), call: outcome.call, error: null };
  } catch (error) {
    if (error instanceof UsageLimitError) throw error;
    return { check: asked(null, null), call: null, error: `${label} could not be asked: ${(error as Error).message}` };
  }
}

/**
 * Puts each (route, clue) the answer flags to the accusation judge, all at
 * once. With none flagged, nothing runs. A call that fails after its retries
 * is the confirmation's `error`; the usage limit is thrown, as for any call.
 */
export async function confirmSkippable(input: ConfirmInput): Promise<Confirmation> {
  const routes = new Map(judgeRoutes(input.graph).map((route) => [route.route, route]));
  const pairs = flagged(input.answer);
  const unknown = [...new Set(pairs.map(({ route }) => route).filter((route) => !routes.has(route)))];
  if (unknown.length > 0) return { checks: [], calls: [], error: `routes names ${unknown.join(", ")}, not a route of the case` };
  if (pairs.length === 0) return { checks: [], calls: [], error: null };
  const results = await mapPool(pairs, pairs.length, ({ route, clue }) => check(input, routes.get(route)!, clue));
  const errors = results.flatMap((result) => (result.error ? [result.error] : []));
  return {
    checks: results.map((result) => result.check),
    calls: results.flatMap((result) => (result.call ? [result.call] : [])),
    error: errors.length > 0 ? errors.join("; ") : null,
  };
}

/**
 * The answer with each major `skippable` finding that names no clue the
 * accusation judge confirmed made minor, saying why.
 */
export function settleSkippable(answer: Record<string, unknown>, checks: readonly SkippableCheck[]): Record<string, unknown> {
  const confirmed = new Set(checks.filter((check) => check.ruling === "proven").map((check) => check.clue));
  const findings = (answer.findings as Finding[]).map((finding) =>
    finding.kind !== "skippable" || finding.severity !== "major" || finding.ids.some((id) => confirmed.has(id))
      ? finding
      : {
          ...finding,
          severity: "minor",
          explanation: `${finding.explanation} (Minor: the game's accusation judge did not rule the culprit proven without it on any route.)`,
        },
  );
  return { ...answer, findings };
}
