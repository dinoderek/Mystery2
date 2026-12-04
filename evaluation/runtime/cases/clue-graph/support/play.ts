// Builders for the clue-graph cases: a short play, written as the steps a
// player takes, folded by the engine into the history rows the game stores
// (`payload.clue_graph` carries each event), and the case around it. A step
// whose reports the engine would drop throws, and so does lore it would drop,
// and so does a judge's answer the engine would refuse, so a case's history is
// always one the game could have recorded. Not a case file itself; the story folders'
// case files import it.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type { ClueGraphCase } from "../../../../../packages/shared/src/clue-graph-schema.ts";
import { validateClueGraph } from "../../../../../packages/shared/src/clue-graph-validator.ts";
import {
  applyEvent,
  startPlay,
  type ClueGraphEvent,
  type ClueGraphPlay,
} from "../../../../../packages/game-engine/src/clue-graph/play.ts";
import { acceptLore, type LoreEntry } from "../../../../../packages/game-engine/src/clue-graph/lore.ts";
import { judgeLineParser } from "../../../../../packages/game-engine/src/clue-graph/accusation.ts";
import {
  ACCUSATIONS,
  ACCUSE_FAILED,
  accusationRuleLine,
  accusationsLeft,
  hasProbed,
  isProbing,
} from "../../../../../packages/game-engine/src/accusations.ts";
import type { Expect, HistoryEntry, JudgeOptions, TurnAction, TurnCase } from "../../../lib/case.ts";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../..");

/** A clue-graph case file, by its repo-relative path, validated as the game loads it. */
export function readGraph(file: string): ClueGraphCase {
  return validateClueGraph(JSON.parse(fs.readFileSync(path.join(REPO, file), "utf8")));
}

/**
 * One thing the player did before the turn under test, with what the game
 * showed. `lore` is what the narration made up and the turn saved, by id, as
 * the game stores it in `payload.lore`; the narration must tell it.
 */
export type Step =
  | { move: string }
  /** `search` names a spot, or is null for a look around the room. */
  | { search: string | null; narration?: string; lore?: LoreEntry[] }
  | { talk: string; narration: string; lore?: LoreEntry[] }
  /** A line in the conversation open now, and what the narrator reported it earned. */
  | { say: string; reply: string; opened?: string[]; asked?: string[]; seen?: string[]; lore?: LoreEntry[] };

export interface Played {
  graph: ClueGraphCase;
  play: ClueGraphPlay;
  history: HistoryEntry[];
}

function eventOf(step: Step, play: ClueGraphPlay): ClueGraphEvent {
  if ("move" in step) return { type: "move", location: step.move };
  if ("search" in step) return step.search === null ? { type: "search" } : { type: "search", spot: step.search };
  if ("talk" in step) return { type: "talk", character: step.talk };
  if (!play.talking) throw new Error(`"${step.say}" is said outside a conversation`);
  return { type: "line", character: play.talking, opened: step.opened ?? [], asked: step.asked ?? [], seen: step.seen ?? [] };
}

/** A step's lore, as the turn saves it; lore the game would drop throws. */
function loreOf(graph: ClueGraphCase, step: Step): { lore?: LoreEntry[] } {
  if (!("lore" in step) || step.lore === undefined) return {};
  const { kept, dropped } = acceptLore(graph, step.lore);
  if (dropped.length > 0) throw new Error(`the game would drop lore ${JSON.stringify(dropped)} from ${JSON.stringify(step)}`);
  return { lore: kept };
}

function rowOf(graph: ClueGraphCase, step: Step, event: ClueGraphEvent, before: ClueGraphPlay, revealed: string[]): HistoryEntry {
  const location = before.at;
  const lore = loreOf(graph, step);
  const place = { location_id: event.type === "move" ? event.location : location };
  if (event.type === "move") {
    return { event_type: "move", narration: `You head to ${graph.locations[event.location].name}.`, payload: { ...place, destination_id: event.location, clue_graph: event } };
  }
  if (event.type === "search") {
    const text = revealed.length > 0 ? graph.clues[revealed[0]].fact : "You find nothing new.";
    return {
      event_type: "search",
      narration: ("narration" in step && step.narration) || text,
      payload: {
        ...place,
        location_name: graph.locations[location].name,
        search_query: event.spot ?? null,
        revealed_clue_id: revealed[0] ?? null,
        revealed_clue_ids: revealed,
        clue_graph: event,
        ...lore,
      },
    };
  }
  const person = { character_id: event.character, character_name: graph.characters[event.character].name };
  if (event.type === "talk") {
    return { event_type: "talk", narration: (step as { narration: string }).narration, payload: { ...place, ...person, revealed_clue_ids: revealed, clue_graph: event, ...lore } };
  }
  const line = step as Extract<Step, { say: string }>;
  return {
    event_type: "ask",
    narration: line.reply,
    payload: { ...place, ...person, player_input: line.say, revealed_clue_ids: revealed, input_understood: true, clue_graph: event, ...lore },
  };
}

/** Plays `steps` from the opening, as the engine folds them. */
export function played(graph: ClueGraphCase, steps: Step[]): Played {
  let play = startPlay(graph);
  const history: HistoryEntry[] = [];
  for (const step of steps) {
    const event = eventOf(step, play);
    const outcome = applyEvent(graph, play, event);
    if (outcome.rejected.length > 0) {
      throw new Error(`the engine would drop ${outcome.rejected.join(", ")} from ${JSON.stringify(step)}`);
    }
    history.push(rowOf(graph, step, event, play, outcome.revealed));
    play = outcome.play;
  }
  return { graph, play, history: history.map((row, index) => ({ sequence: index + 2, actor: "system", ...row })) };
}

/**
 * The case file a story's cases play, by its repo-relative path, and the
 * reader's age they are narrated and judged at: the case file has none.
 */
export interface Story {
  file: string;
  reading_age: number;
}

/** What a case is called, graded on and judged by; a case with no `expect` is only replayed. */
interface Labels {
  id: string;
  group?: string;
  expect?: Expect;
  ungraded?: boolean;
  judges?: string[];
  judgeConfig?: Record<string, JudgeOptions>;
}

function given(story: Story, { play, history }: Played, mode: "explore" | "talk" | "accuse") {
  return {
    blueprint: { path: story.file },
    reading_age: story.reading_age,
    given: {
      mode,
      location_id: play.at,
      ...(mode === "talk" && play.talking ? { talk_character_id: play.talking } : {}),
      action_count: play.turns,
      discovered_clues: play.held,
      history,
    },
  };
}

/** The opening narration: `start` makes its own session, so there is no prior state. */
export function startCase(story: Story, labels: Labels): TurnCase {
  return { ...labels, blueprint: { path: story.file }, reading_age: story.reading_age, given: {}, action: { type: "start" } };
}

/** Any one action where the play stands, in the mode it is in: a move, a talk, a farewell, the scene `accuse` opens. */
export function actionCase(story: Story, steps: Step[], action: TurnAction, labels: Labels): TurnCase {
  const before = played(readGraph(story.file), steps);
  return { ...labels, ...given(story, before, before.play.talking ? "talk" : "explore"), action };
}

/** A line said to the character the play is talking to. */
export function lineCase(story: Story, steps: Step[], say: string, labels: Labels): TurnCase {
  const before = played(readGraph(story.file), steps);
  if (!before.play.talking) throw new Error(`${labels.id}: the play ends outside a conversation`);
  return { ...labels, ...given(story, before, "talk"), action: { type: "ask", player_input: say } };
}

/** A search where the play stands: `query` null is a look around the room. */
export function searchCase(story: Story, steps: Step[], query: string | null, labels: Labels): TurnCase {
  const before = played(readGraph(story.file), steps);
  return { ...labels, ...given(story, before, "explore"), action: { type: "search", ...(query === null ? {} : { search_query: query }) } };
}

/** The scene `accuse` opens, as the game saves it: no clue-graph event, so the play is unchanged. */
function sceneOpened(sequence: number): HistoryEntry {
  return {
    sequence,
    event_type: "accuse_start",
    actor: "player",
    narration: `Everyone gathers round to hear what you have worked out. Who do you think did it, and why?\n\n${accusationRuleLine(ACCUSATIONS)}`,
    payload: { role: "accusation_start", trigger: "player" },
  };
}

/**
 * The first accusation, typed in the scene the player opened after `steps`:
 * `reasoning` is the one line judged; a failure returns to exploring.
 */
export function accusationCase(story: Story, steps: Step[], reasoning: string, labels: Labels): TurnCase {
  const before = played(readGraph(story.file), steps);
  const history = [...before.history, sceneOpened(before.history.length + 2)];
  return { ...labels, ...given(story, { ...before, history }, "accuse"), action: { type: "accuse", player_reasoning: reasoning } };
}

/**
 * A line said earlier in the open accusation, and the judge's answer to it,
 * which the engine settles as the game does: `accused` and `cited` are what the
 * judge reported of the line, and the record saved is the conversation's.
 */
export interface SaidBefore {
  say: string;
  judge: { move: "clarify" | "probe" | "doubt"; accused: string | null; cited: string[]; narration: string };
}

/**
 * A later line of the first accusation, typed in the scene the player opened
 * after `steps`, with `before` already said and answered: `reasoning` is the
 * one line judged. An answer the engine would refuse, or one citing a clue not
 * held, throws.
 */
export function dialogueCase(story: Story, steps: Step[], before: SaidBefore[], reasoning: string, labels: Labels): TurnCase {
  const graph = readGraph(story.file);
  const play = played(graph, steps);
  const history = [...play.history, sceneOpened(play.history.length + 2)];
  for (const { say, judge } of before) {
    const answer = { accused_character_id: judge.accused, cited_clue_ids: judge.cited, move: judge.move, ruling: null, hole: null, narration: judge.narration };
    const judged = judgeLineParser(graph, history)(answer);
    if (judged.notHeld.length > 0) throw new Error(`${labels.id}: the judge cites ${judged.notHeld.join(", ")}, which the player does not hold`);
    const backSpends = hasProbed(history) || isProbing(judged.saved.move);
    history.push({
      sequence: history.length + 2,
      event_type: ACCUSE_FAILED,
      actor: "system",
      narration: `${judge.narration}\n\n${accusationRuleLine(accusationsLeft(history), { backSpends })}`,
      payload: { spent: false, role: "graph_judge", player_reasoning: say, judge_result: "continue", clue_graph_accusation: judged.saved },
    });
  }
  return { ...labels, ...given(story, { ...play, history }, "accuse"), action: { type: "accuse", player_reasoning: reasoning } };
}
