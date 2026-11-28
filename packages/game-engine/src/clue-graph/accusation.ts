// The accusation on a clue-graph case (`docs/clue-graph.md`, "Accusation"): a
// conversation with the judge. The engine decides each round from the graph,
// the clues held and everything the conversation has said; the narrator only
// reports who this line names and which of their clues it cites, then words
// what the engine decided as the judge. Before the case is resolved the narrator is
// given only what the investigator holds; a won closing scene, and the questions
// asked after it, get the truth.

import { ruleMet } from "../../../shared/src/clue-graph-reach.ts";
import { relevantClues } from "../../../shared/src/clue-graph-route.ts";
import type { ClueGraphCase, ClueGraphRule } from "../../../shared/src/clue-graph-schema.ts";
import {
  parseGraphAccusationRoundOutput,
  parseGraphEndingOutput,
  type GraphAccusationOutput,
  type GraphVerdictOutput,
} from "../ai-contracts.ts";
import { CLARIFY, isLastAccusation, openRounds, roundsHeard, ROUNDS_PER_ACCUSATION } from "../accusations.ts";
import { playOf } from "./history.ts";
import { currentLeads, notebook, type NotebookEntry } from "./leads.ts";
import { isLive, searchKey, sourceCharacter, supportedConclusions, type ClueGraphPlay } from "./play.ts";

/** What the narrator reports of one accusation: who was named, and which held clues were cited. */
export interface AccusationReport {
  accused: string | null;
  cited: string[];
}

/**
 * What the engine decided on a round: `win`; `not_yet`, unproven, the
 * conversation going on or set aside; `lose`, the last accusation closed unproven.
 */
export const ACCUSATION_VERDICTS = ["win", "not_yet", "lose"] as const;
export type AccusationVerdict = (typeof ACCUSATION_VERDICTS)[number];

/** What an accusation event saves, beside the player's reasoning. */
export interface SavedAccusation extends AccusationReport {
  verdict: AccusationVerdict;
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

/** The clues the player can cite for the culprit: none unless the culprit conclusion holds. */
export function supportingClues(graph: ClueGraphCase, play: ClueGraphPlay): string[] {
  const { conclusion } = culpritOf(graph);
  if (!supportedConclusions(graph, play).includes(conclusion)) return [];
  const out = new Set<string>();
  supportOf(graph, graph.conclusions[conclusion].rule, (id) => isLive(play, id), out);
  return play.held.filter((id) => out.has(id));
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

/**
 * The rule. The true culprit named wins when the player holds the confession,
 * or a culprit conclusion holds and they cited one of its clues. Anything
 * else, a right name without support included, leaves the case unproven.
 */
function proves(graph: ClueGraphCase, play: ClueGraphPlay, report: AccusationReport): boolean {
  if (report.accused !== culpritOf(graph).character) return false;
  if (confessionClues(graph).some((id) => isLive(play, id))) return true;
  const support = new Set(supportingClues(graph, play));
  return report.cited.some((id) => support.has(id));
}

/** Whether an unproven round closes the open accusation: the judge has now heard as many as one gets. */
export function closesAccusation(history: HistoryRow[]): boolean {
  return roundsHeard(history) + 1 >= ROUNDS_PER_ACCUSATION;
}

/**
 * One round of the accusation, decided on everything the conversation has
 * said (`report` is cumulative): a win, or unproven, which loses only when it
 * closes the last accusation.
 */
export function decideAccusation(
  graph: ClueGraphCase,
  play: ClueGraphPlay,
  history: HistoryRow[],
  report: AccusationReport,
): AccusationVerdict {
  if (proves(graph, play, report)) return "win";
  return closesAccusation(history) && isLastAccusation(history) ? "lose" : "not_yet";
}

/**
 * The accusation so far as one report: whoever was last named, this line's
 * name first, and every clue cited in any of its rounds.
 */
export function conversationReport(history: HistoryRow[], report: AccusationReport): AccusationReport {
  const earlier = openRounds(history)
    .map((event) => event.payload?.clue_graph_accusation as AccusationReport | undefined)
    .filter((saved): saved is AccusationReport => saved !== undefined);
  const named = earlier.map((saved) => saved.accused).filter((id): id is string => id !== null);
  return {
    accused: report.accused ?? named.at(-1) ?? null,
    cited: [...new Set([...earlier.flatMap((saved) => saved.cited), ...report.cited])],
  };
}

/** What the engine makes of the narrator's report: the accusation it saves, and the cited clues it dropped as not held. */
export interface SettledAccusation {
  saved: SavedAccusation;
  notHeld: string[];
}

/**
 * Settles a report the game accepted (its accused is in the case, or null):
 * it joins what the open accusation has already said, a clue the player does
 * not hold cannot be cited, so it is dropped, and the engine decides on what
 * is left.
 */
export function settleAccusation(
  graph: ClueGraphCase,
  play: ClueGraphPlay,
  history: HistoryRow[],
  report: AccusationReport,
): SettledAccusation {
  const notHeld = report.cited.filter((id) => !play.held.includes(id));
  const joined = conversationReport(history, { accused: report.accused, cited: report.cited.filter((id) => play.held.includes(id)) });
  const accusation = { accused: joined.accused, cited: joined.cited.filter((id) => play.held.includes(id)) };
  return { saved: { ...accusation, verdict: decideAccusation(graph, play, history, accusation) }, notHeld };
}

/** A decided report: what the event saves, and how the narrator is asked to word it. */
export interface JudgedReport extends SettledAccusation {
  /** The verdict when it ends the case, else null. */
  result: "win" | "lose" | null;
  /** The round closes the open accusation unproven, spending it, without ending the case. */
  spent: boolean;
  /** The role that words it, and what its request adds to the report's. */
  reply: SavedAccusation & { role: ReturnType<typeof accusationRole>; closing: boolean };
  /** The parser for the narrator's wording. */
  parse: (value: unknown) => GraphVerdictOutput;
}

/**
 * From the narrator's report to the request for its reply, as the game and its
 * replay both take it: the engine decides on the history's play and picks the
 * role, the request fields and the parser. Null when the report names someone
 * the case does not hold, which each caller refuses in its own way.
 */
export function judgeReport(graph: ClueGraphCase, history: HistoryRow[], report: GraphAccusationOutput): JudgedReport | null {
  const accused = report.accused_character_id;
  if (accused !== null && !Object.hasOwn(graph.characters, accused)) return null;
  const play = playOf(graph, history);
  const settled = settleAccusation(graph, play, history, { accused, cited: report.cited_clue_ids });
  const { verdict } = settled.saved;
  const ended = resolves(verdict);
  const closing = !ended && closesAccusation(history);
  return {
    ...settled,
    result: ended ? verdict : null,
    spent: closing,
    reply: { role: accusationRole(verdict), ...settled.saved, closing },
    parse: ended ? parseGraphEndingOutput : parseGraphAccusationRoundOutput,
  };
}

/** The clues a lead is about: the character's, or the spot's. */
function leadClues(graph: ClueGraphCase, key: string): string[] {
  const [kind, rest] = [key.slice(0, key.indexOf(":")), key.slice(key.indexOf(":") + 1)];
  if (kind === "meet" || kind === "talk")
    return Object.keys(graph.clues).filter((id) => sourceCharacter(graph.clues[id]) === rest);
  return Object.keys(graph.clues).filter((id) => {
    const clue = graph.clues[id];
    return clue.kind === "evidence" && searchKey(clue.source.location, clue.source.spot) === rest;
  });
}

/**
 * The lead an unproven round points at: of the notebook's leads, the first whose
 * person or spot holds a clue not yet held on a way to the culprit other than
 * the confession, else the first lead; null when there is none. It names who
 * or where, as every lead does.
 */
export function questionLead(graph: ClueGraphCase, play: ClueGraphPlay, towardClues?: Set<string>, excluded: string[] = []): string | null {
  const { conclusion, character } = culpritOf(graph);
  const blocked = new Set([character, ...excluded].flatMap((id) => [`meet:${id}`, `talk:${id}`]));
  const leads = currentLeads(graph, play).filter((lead) => !blocked.has(lead.key));
  // The confession's way runs through the culprit, so pointing there would say who did it.
  const onTheWay = towardClues ?? relevantClues(graph, graph.conclusions[conclusion].rule, new Set(confessionClues(graph)));
  const toward = leads.find((lead) =>
    leadClues(graph, lead.key).some((id) => onTheWay.has(id) && !play.held.includes(id)),
  );
  return (toward ?? leads[0])?.text ?? null;
}

/** A person the accusation can name, as the player knows them. */
export interface AccusablePerson {
  id: string;
  name: string;
}

/** The kinds of reply an unproven round gets, saved as its `reply_kind`. */
export const REPLY_KINDS = ["flaw", "alternative", "missing", CLARIFY] as const;

/** Only the material needed to explain this failed case, never a correctness flag. */
export type AccusationReply =
  | { kind: "flaw"; cleared_by: NotebookEntry[] }
  | { kind: "flaw"; retracted: Array<{ statement: NotebookEntry; taken_back_by: string }> }
  | { kind: "alternative"; people: AccusablePerson[]; lead: string | null }
  | { kind: "missing"; fact_kind: string; lead: string | null }
  /** Nothing to judge yet: the investigator has not said who (`who`), or what shows it (`why`). */
  | { kind: typeof CLARIFY; need: "who" | "why" };

/** Choose the closest unfinished non-confession branch, preserving authored order on ties. */
function missingOnRoute(graph: ClueGraphCase, play: ClueGraphPlay, rule: ClueGraphRule): string[] {
  if (typeof rule === "string") {
    if (Object.hasOwn(graph.conclusions, rule)) return missingOnRoute(graph, play, graph.conclusions[rule].rule);
    return isLive(play, rule) ? [] : [rule];
  }
  const branches = ("all" in rule ? rule.all : rule.any).map((part) => missingOnRoute(graph, play, part));
  if ("all" in rule) return [...new Set(branches.flat())];
  const confessions = new Set(confessionClues(graph));
  const ordinary = branches.filter((branch) => !branch.some((id) => confessions.has(id)));
  return (ordinary.length ? ordinary : branches).reduce((best, branch) => branch.length < best.length ? branch : best);
}

function missingReply(graph: ClueGraphCase, play: ClueGraphPlay): AccusationReply {
  const missing = missingOnRoute(graph, play, graph.conclusions[culpritOf(graph).conclusion].rule);
  const kind = missing.length ? graph.clues[missing[0]].kind : null;
  const fact_kind = kind === "evidence" ? "something you can see or touch that links someone to what happened"
    : kind === "statement" ? "an account of who was where when it happened"
    : kind === "tell" ? "an observed detail that connects someone to what happened"
    : "a link between the clues you hold and the person you accuse";
  return { kind: "missing", fact_kind, lead: questionLead(graph, play) };
}

interface AccusationRoute {
  clues: string[];
  clears: string[];
}

/** Keep clearing conclusions as exclusions: the other clues on that route alone leave those people possible. */
function accusationRoutes(graph: ClueGraphCase, rule: ClueGraphRule): AccusationRoute[] {
  if (typeof rule === "string") {
    const conclusion = graph.conclusions[rule];
    if (!conclusion) return [{ clues: [rule], clears: [] }];
    if (conclusion.clears) return [{ clues: [], clears: [conclusion.clears] }];
    return accusationRoutes(graph, conclusion.rule);
  }
  if ("any" in rule) return rule.any.flatMap((part) => accusationRoutes(graph, part));
  return rule.all.reduce<AccusationRoute[]>((routes, part) => routes.flatMap((route) =>
    accusationRoutes(graph, part).map((more) => ({ clues: [...route.clues, ...more.clues], clears: [...route.clears, ...more.clears] }))),
  [{ clues: [], clears: [] }]);
}

/** Other people the cited route still needs to exclude, never names guessed from prose. */
function alternativePeople(graph: ClueGraphCase, play: ClueGraphPlay, report: AccusationReport): AccusablePerson[] {
  const { conclusion, character } = culpritOf(graph);
  const routes = accusationRoutes(graph, graph.conclusions[conclusion].rule);
  const fits = new Set(routes.filter((route) => route.clues.some((id) => report.cited.includes(id))).flatMap((route) => route.clears));
  const cleared = new Set(supportedConclusions(graph, play).map((id) => graph.conclusions[id].clears));
  return Object.entries(graph.characters)
    .filter(([id]) => fits.has(id) && !cleared.has(id) && id !== report.accused && id !== character)
    .map(([id, person]) => ({ id, name: person.name }));
}

/**
 * Who comes first: with nobody named there is nothing to judge. Then flaws;
 * then, with nothing cited, the question what shows it; then alternatives,
 * which follow the graph's elimination routes; else what is missing.
 */
export function accusationReply(graph: ClueGraphCase, play: ClueGraphPlay, report: AccusationReport): AccusationReply {
  if (report.accused === null) return { kind: CLARIFY, need: "who" };
  const entries = notebook(graph, play);
  const cited = report.cited.filter((id) => play.held.includes(id));
  const retracted = entries.filter((entry) => entry.taken_back && cited.includes(entry.id))
    .map((statement) => ({ statement, taken_back_by: statement.from }));
  if (retracted.length) return { kind: "flaw", retracted };

  const clearing = new Set<string>();
  for (const conclusion of Object.values(graph.conclusions)) {
    if (conclusion.clears === report.accused && ruleMet(graph, conclusion.rule, (id) => isLive(play, id)))
      supportOf(graph, conclusion.rule, (id) => isLive(play, id), clearing);
  }
  if (clearing.size) return { kind: "flaw", cleared_by: entries.filter((entry) => clearing.has(entry.id)) };
  if (!cited.length) return { kind: CLARIFY, need: "why" };

  if (report.accused !== culpritOf(graph).character) {
    const people = alternativePeople(graph, play, { ...report, cited });
    const toward = new Set(Object.values(graph.conclusions).filter((conclusion) => people.some((person) => person.id === conclusion.clears))
      .flatMap((conclusion) => [...relevantClues(graph, conclusion.rule)]));
    if (people.length) return { kind: "alternative", people, lead: questionLead(graph, play, toward, [report.accused]) };
  }
  return missingReply(graph, play);
}

/** What the narrator reads before the case is resolved: only what the player holds. */
export interface GraphAccusationContext {
  people: AccusablePerson[];
  /** The notebook: every held clue as its saved line. */
  held: NotebookEntry[];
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
    /** The held clues that showed it: the confession, or the supporting clues cited. */
    showed_it: string[];
    /** How many actions the case took (`docs/game.md`, "Commands and what they count"). */
    action_count: number;
  }
  | {
    outcome: "lose";
    action_count: number;
  };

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

/**
 * What the narrator words an accusation from. Before the case is resolved it never
 * says what the engine decided, so a right name and a wrong one read the same:
 * the case is not proven, with only its selected reply material.
 * Once resolved, it carries the ending.
 */
export interface GraphVerdictContext extends GraphAccusationContext {
  /** Before resolution: the reported name and the engine's reply material. Held contains only citations. */
  accused?: string | null;
  reply?: AccusationReply;
  /** Before resolution: this is the judge's last answer on the open accusation, which it sets aside. */
  closing?: boolean;
  /** Set only once the case is resolved. */
  ending?: GraphEnding;
}

export function accusationContext(graph: ClueGraphCase, play: ClueGraphPlay): GraphAccusationContext {
  return {
    people: Object.entries(graph.characters).map(([id, person]) => ({ id, name: person.name })),
    held: notebook(graph, play),
  };
}

export function verdictContext(
  graph: ClueGraphCase,
  play: ClueGraphPlay,
  verdict: AccusationVerdict,
  report: AccusationReport = { accused: null, cited: [] },
  { closing = false, actionCount = 0 }: { closing?: boolean; actionCount?: number } = {},
): GraphVerdictContext {
  const { accused, cited } = report;
  const base = accusationContext(graph, play);
  if (!resolves(verdict)) {
    const reply = accusationReply(graph, play, { accused, cited });
    return {
      people: base.people.filter((person) => person.id === accused),
      held: base.held.filter((entry) => cited.includes(entry.id)),
      accused,
      reply,
      closing,
    };
  }
  if (verdict === "lose") return { ...base, ending: { outcome: "lose", action_count: actionCount } };
  const { conclusion, character } = culpritOf(graph);
  const confession = confessionClues(graph).filter((id) => isLive(play, id));
  const support = new Set(supportingClues(graph, play));
  const showed = confession.length > 0 ? confession : cited.filter((id) => support.has(id));
  return {
    ...base,
    ending: {
      outcome: "win",
      culprit: graph.characters[character].name,
      what_happened: graph.conclusions[conclusion].text,
      motive: graph.truth.motive,
      showed_it: showed,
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

/** Whether a verdict ends the case. */
export function resolves(verdict: AccusationVerdict): verdict is "win" | "lose" {
  return verdict === "win" || verdict === "lose";
}

/** The role that words a decided round: the closing scene, or the judge's reply. */
function accusationRole(verdict: AccusationVerdict): "graph_ending" | "graph_accusation_round" {
  return resolves(verdict) ? "graph_ending" : "graph_accusation_round";
}

/** The kind of reply an unproven round's context hands the narrator, as its event saves it. */
export function replyKindOf(context: { graph_accusation_context?: unknown }): AccusationReply["kind"] {
  const reply = (context.graph_accusation_context as GraphVerdictContext | undefined)?.reply;
  if (!reply) throw new Error("an unproven round's context carries no reply");
  return reply.kind;
}
