// The accusation on a clue-graph case (`docs/clue-graph.md`, "Accusation"): a
// dialogue the judge leads and decides. One role, `graph_judge`, answers each
// line of the investigator's: it reads the whole case, the notebook and the
// conversation, asks who or why, probes, raises doubt, and rules. The engine
// keeps the guards: a win needs a ruling of proven on the true culprit with a
// held clue cited, cited clues not held are dropped, and at the turn cap the
// judge must rule. It also counts the accusations left and the loss
// (`accusations.ts`). A won closing scene, and the questions after it, get the
// truth; a lost one gets nothing of it.

import { ruleMet } from "../../../shared/src/clue-graph-reach.ts";
import type { ClueGraphCase, ClueGraphRule } from "../../../shared/src/clue-graph-schema.ts";
import { parseGraphJudgeOutput, type GraphJudgeOutput, type JudgeMove, type Ruling } from "../ai-contracts.ts";
import { accusationsLeft, isLastAccusation, judgeTurnsLeft, openRounds } from "../accusations.ts";
import { playOf } from "./history.ts";
import { notebook, type NotebookEntry } from "./leads.ts";
import { isLive, type ClueGraphPlay } from "./play.ts";

/** Who an accusation accuses, and the held clues it has used. */
export interface AccusationRecord {
  accused: string | null;
  cited: string[];
}

/** What an accusation event saves of the judge's answer to a line, beside the player's reasoning. */
export interface SavedJudgeLine extends AccusationRecord {
  move: JudgeMove;
  ruling: Ruling | null;
  hole: string | null;
}

interface HistoryRow {
  event_type: string;
  payload?: Record<string, unknown> | null;
}

export function culpritOf(graph: ClueGraphCase): { conclusion: string; character: string } {
  const [conclusion, { culprit }] = Object.entries(graph.conclusions).find(([, value]) => value.culprit !== undefined)!;
  return { conclusion, character: culprit! };
}

/** The held clues, not taken back, that make a met rule hold: every met branch's. */
function supportOf(graph: ClueGraphCase, rule: ClueGraphRule, live: (id: string) => boolean, out: Set<string>): void {
  if (typeof rule === "string") {
    if (Object.hasOwn(graph.conclusions, rule)) supportOf(graph, graph.conclusions[rule].rule, live, out);
    else if (live(rule)) out.add(rule);
    return;
  }
  for (const part of "all" in rule ? rule.all : rule.any)
    if (ruleMet(graph, part, live)) supportOf(graph, part, live, out);
}

/** The leaves a rule names, through the conclusions it names. */
function leaves(graph: ClueGraphCase, rule: ClueGraphRule, out = new Set<string>()): Set<string> {
  if (typeof rule !== "string") ("all" in rule ? rule.all : rule.any).forEach((part) => leaves(graph, part, out));
  else if (Object.hasOwn(graph.conclusions, rule)) leaves(graph, graph.conclusions[rule].rule, out);
  else out.add(rule);
  return out;
}

/** The culprit's confession: their gated true statements the culprit conclusion names. */
export function confessionClues(graph: ClueGraphCase): string[] {
  const { conclusion, character } = culpritOf(graph);
  return [...leaves(graph, graph.conclusions[conclusion].rule)].filter((id) => {
    const clue = graph.clues[id];
    return clue?.kind === "statement" && clue.truth && clue.reached.by === "gated" && clue.source.character === character;
  });
}

/** Each way a rule can hold, as the clues it takes, through the conclusions it names. */
function waysOf(graph: ClueGraphCase, rule: ClueGraphRule): string[][] {
  if (typeof rule === "string") {
    if (Object.hasOwn(graph.conclusions, rule)) return waysOf(graph, graph.conclusions[rule].rule);
    return [[rule]];
  }
  if ("any" in rule) return rule.any.flatMap((part) => waysOf(graph, part));
  return rule.all.reduce<string[][]>(
    (ways, part) => ways.flatMap((way) => waysOf(graph, part).map((more) => [...new Set([...way, ...more])])),
    [[]],
  );
}

/**
 * The authored routes to the culprit, each a set of clues known to be enough
 * when the investigator holds and uses them. The judge reads them as sound
 * arguments, never as the only ones; the engine wins nothing from them.
 */
export function sufficientArguments(graph: ClueGraphCase): string[][] {
  const seen = new Set<string>();
  return waysOf(graph, graph.conclusions[culpritOf(graph).conclusion].rule).filter((way) => {
    const key = [...way].sort().join(" ");
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** The accusation so far, from its saved lines: whoever was last named, and every clue cited. */
export function accusationSoFar(history: HistoryRow[]): AccusationRecord & { moves: JudgeMove[] } {
  const saved = openRounds(history)
    .map((event) => event.payload?.clue_graph_accusation as Partial<SavedJudgeLine> | undefined)
    .filter((line): line is Partial<SavedJudgeLine> => line !== undefined);
  const named = saved.map((line) => line.accused).filter((id): id is string => typeof id === "string");
  return {
    accused: named.at(-1) ?? null,
    cited: [...new Set(saved.flatMap((line) => line.cited ?? []))],
    moves: saved.map((line) => line.move).filter((move): move is JudgeMove => typeof move === "string"),
  };
}

/** A clue as the judge reads it: the fact itself, who or where it came from, and whether a statement is true. */
export interface JudgeClue {
  id: string;
  kind: "evidence" | "statement" | "tell";
  fact: string;
  from: string;
  true?: boolean;
  why_false?: string;
}

/** What the judge reads: the whole case, the notebook, the conversation's record and how long it may go on. */
export interface GraphJudgeContext {
  case: {
    culprit: string;
    what_happened: string;
    motive: string;
    timeline: string[];
    people: Array<{ id: string; name: string; role: string }>;
    clues: JudgeClue[];
    conclusions: Array<{ id: string; text: string; clears?: string; culprit?: string; resolves?: string }>;
    /** Authored routes to the culprit: clue sets known to be enough, not the only ones. */
    sufficient_arguments: string[][];
  };
  /** The investigator's notebook: every held clue as its saved line. */
  notebook: NotebookEntry[];
  /** Held clues, not taken back, that clear each person they clear. */
  cleared: Array<{ person: string; by: string[] }>;
  /** Held statements since taken back: they no longer stand. */
  taken_back: string[];
  /** The accusation so far: who it accuses, the clues it has cited, the judge's moves. */
  so_far: AccusationRecord & { moves: JudgeMove[] };
  /** The judge's turns left on this accusation, this one included. */
  turns_left: number;
  /** This is the judge's last turn on the accusation: it must rule. */
  must_rule: boolean;
  /** This is the investigator's last accusation: a ruling of not proven ends the case. */
  last_accusation: boolean;
}

function sourceOf(graph: ClueGraphCase, id: string): string {
  const clue = graph.clues[id];
  if (clue.kind !== "evidence") return graph.characters[clue.source.character].name;
  const place = graph.locations[clue.source.location].name;
  return clue.source.spot ? `${place}: ${clue.source.spot}` : place;
}

/** Held, live clues that clear each person. */
function clearedBy(graph: ClueGraphCase, play: ClueGraphPlay): GraphJudgeContext["cleared"] {
  const live = (id: string) => isLive(play, id);
  const byPerson = new Map<string, Set<string>>();
  for (const conclusion of Object.values(graph.conclusions)) {
    if (!conclusion.clears || !ruleMet(graph, conclusion.rule, live)) continue;
    const clues = byPerson.get(conclusion.clears) ?? new Set<string>();
    supportOf(graph, conclusion.rule, live, clues);
    byPerson.set(conclusion.clears, clues);
  }
  return [...byPerson].map(([person, clues]) => ({ person, by: play.held.filter((id) => clues.has(id)) }));
}

export function judgeContext(graph: ClueGraphCase, history: HistoryRow[]): GraphJudgeContext {
  const play = playOf(graph, history);
  const { conclusion, character } = culpritOf(graph);
  const turnsLeft = judgeTurnsLeft(history);
  return {
    case: {
      culprit: character,
      what_happened: graph.conclusions[conclusion].text,
      motive: graph.truth.motive,
      timeline: graph.truth.timeline,
      people: Object.entries(graph.characters).map(([id, person]) => ({ id, name: person.name, role: person.role })),
      clues: Object.entries(graph.clues).map(([id, clue]) => ({
        id,
        kind: clue.kind,
        fact: clue.fact,
        from: sourceOf(graph, id),
        ...(clue.kind === "statement" ? { true: clue.truth, ...(clue.why ? { why_false: clue.why } : {}) } : {}),
      })),
      conclusions: Object.entries(graph.conclusions).map(([id, entry]) => ({
        id,
        text: entry.text,
        ...(entry.clears ? { clears: entry.clears } : {}),
        ...(entry.culprit ? { culprit: entry.culprit } : {}),
        ...(entry.resolves ? { resolves: entry.resolves } : {}),
      })),
      sufficient_arguments: sufficientArguments(graph),
    },
    notebook: notebook(graph, play),
    cleared: clearedBy(graph, play),
    taken_back: play.held.filter((id) => play.retracted.includes(id)),
    so_far: accusationSoFar(history),
    turns_left: turnsLeft,
    must_rule: turnsLeft <= 1,
    last_accusation: accusationsLeft(history) <= 1,
  };
}

/** What the engine makes of the judge's answer to one line. */
export interface JudgedLine {
  output: GraphJudgeOutput;
  /** What the event saves: the conversation's accused and cited, and the judge's move. */
  saved: SavedJudgeLine;
  /** Cited clues the investigator does not hold, dropped. */
  notHeld: string[];
  /** The case ends: won on a ruling of proven, lost on a ruling of not proven on the last accusation. */
  result: "win" | "lose" | null;
  /** The ruling of not proven spends the accusation. */
  spent: boolean;
}

function contractFailure(reason: string): never {
  throw new Error(`Invalid AI graph_judge output: ${reason}`);
}

/**
 * Checks the judge's answer against the case and settles it, as the game and
 * the runtime replay both take it. The accused must be in the case. The
 * conversation keeps whoever was last named and every held clue cited; a cited
 * clue not held is dropped. At the turn cap the judge must rule. A ruling of
 * proven wins only on the true culprit with a held clue cited that is not taken
 * back: anything else is a contract failure, as any invalid model output is.
 */
export function settleJudgeLine(graph: ClueGraphCase, history: HistoryRow[], output: GraphJudgeOutput): JudgedLine {
  const accused = output.accused_character_id;
  if (accused !== null && !Object.hasOwn(graph.characters, accused)) contractFailure(`accused "${accused}" is not in the case`);
  if (judgeTurnsLeft(history) <= 1 && output.move !== "rule") contractFailure(`the judge must rule on its last turn, not "${output.move}"`);
  const play = playOf(graph, history);
  const notHeld = output.cited_clue_ids.filter((id) => !play.held.includes(id));
  const soFar = accusationSoFar(history);
  const cited = [...new Set([...soFar.cited, ...output.cited_clue_ids])].filter((id) => play.held.includes(id));
  const record = { accused: accused ?? soFar.accused, cited };
  if (output.ruling === "proven") {
    if (record.accused !== culpritOf(graph).character) contractFailure("a ruling of proven on someone who did not do it");
    if (!record.cited.some((id) => isLive(play, id))) contractFailure("a ruling of proven with no held clue cited that still stands");
  }
  const spent = output.ruling === "not_proven";
  const result = output.ruling === "proven" ? "win" : spent && isLastAccusation(history) ? "lose" : null;
  return {
    output,
    saved: { ...record, move: output.move, ruling: output.ruling, hole: output.hole },
    notHeld,
    result,
    spent,
  };
}

/** The parser a judge call is given: the contract, then the engine's checks. */
export function judgeLineParser(graph: ClueGraphCase, history: HistoryRow[]): (value: unknown) => JudgedLine {
  return (value) => settleJudgeLine(graph, history, parseGraphJudgeOutput(value));
}

/** A person the case holds, as the player knows them. */
export interface AccusablePerson {
  id: string;
  name: string;
}

/**
 * The closing scene. A win explains the case: who, why, and the clues that
 * showed it. A loss tells nothing of the answer, so the case can be played
 * again.
 */
export type GraphEnding =
  | {
    outcome: "win";
    culprit: string;
    /** What the culprit conclusion says happened. */
    what_happened: string;
    motive: string;
    /** The held clues the winning argument cited. */
    showed_it: string[];
    /** How many actions the case took (`docs/game.md`, "Commands and what they count"). */
    action_count: number;
  }
  | {
    outcome: "lose";
    action_count: number;
  };

/** What the closing scene is worded from: the people, the notebook and how it ended. */
export interface GraphEndingContext {
  people: AccusablePerson[];
  /** The notebook: every held clue as its saved line. */
  held: NotebookEntry[];
  ending: GraphEnding;
}

/** The whole truth, for the questions asked after a win. */
export interface GraphCaseFile {
  culprit: string;
  what_happened: string;
  motive: string;
  timeline: string[];
  /** Every conclusion the case draws: who it clears, or what loose end it explains. */
  conclusions: string[];
  /** Every false statement, who said it and why. */
  false_statements: Array<{ said_by: string; statement: string; why: string }>;
  /** The investigator's notebook. */
  held: NotebookEntry[];
}

export function endingContext(
  graph: ClueGraphCase,
  play: ClueGraphPlay,
  outcome: "win" | "lose",
  cited: string[] = [],
  actionCount = 0,
): GraphEndingContext {
  const base = {
    people: Object.entries(graph.characters).map(([id, person]) => ({ id, name: person.name })),
    held: notebook(graph, play),
  };
  if (outcome === "lose") return { ...base, ending: { outcome: "lose", action_count: actionCount } };
  const { conclusion, character } = culpritOf(graph);
  return {
    ...base,
    ending: {
      outcome: "win",
      culprit: graph.characters[character].name,
      what_happened: graph.conclusions[conclusion].text,
      motive: graph.truth.motive,
      showed_it: cited.filter((id) => play.held.includes(id)),
      action_count: actionCount,
    },
  };
}

/** What a question after a win is answered from: the whole case. */
export function caseFile(graph: ClueGraphCase, play: ClueGraphPlay): GraphCaseFile {
  const { conclusion, character } = culpritOf(graph);
  return {
    culprit: graph.characters[character].name,
    what_happened: graph.conclusions[conclusion].text,
    motive: graph.truth.motive,
    timeline: graph.truth.timeline,
    conclusions: Object.entries(graph.conclusions)
      .filter(([id]) => id !== conclusion)
      .map(([, entry]) => entry.text),
    false_statements: Object.values(graph.clues).flatMap((clue) =>
      clue.kind === "statement" && clue.truth === false
        ? [{ said_by: graph.characters[clue.source.character].name, statement: clue.fact, why: clue.why ?? "" }]
        : [],
    ),
    held: notebook(graph, play),
  };
}
