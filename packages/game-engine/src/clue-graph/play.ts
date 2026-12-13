// A clue-graph case in play: the events folded into what the player holds.
//
// Everything here is a pure function of the graph and the events, rebuilt on
// every call; nothing is stored beside the events. The model is
// `docs/clue-graph.md`.

import { conditionLeaves, conditionMet, conditionParts, has } from "../../../shared/src/clue-graph-reach.ts";
import {
  FIRST_WORDS_PER_LINE,
  type ClueGraphCase,
  type ClueGraphClue,
  type ClueGraphCondition,
  type ClueGraphGate,
} from "../../../shared/src/clue-graph-schema.ts";

/**
 * The narrator's notebook line for each clue a turn brought out, by clue ID:
 * saved with the event, and what every later reader shows for that clue.
 */
export type NotebookLines = Record<string, string>;

/**
 * What the engine records of a turn. `line` is one line said in the
 * conversation `talk` started: the secrets the narrator says it opened, with
 * the held clues `cited` for each that cited any, the asked clues it answered,
 * and the subject tells it showed. A turn that brings clues out carries their
 * `notebook` lines.
 */
export type ClueGraphEvent =
  | { type: "move"; location: string }
  | { type: "search"; spot?: string; notebook?: NotebookLines }
  | { type: "talk"; character: string; notebook?: NotebookLines }
  | {
      type: "line";
      character: string;
      opened?: string[];
      cited?: Record<string, string[]>;
      asked?: string[];
      seen?: string[];
      notebook?: NotebookLines;
    };

export interface ClueGraphPlay {
  /** Where the player is. */
  at: string;
  /** Actions counted: a move, a search or starting a conversation (`docs/game.md`). */
  turns: number;
  /** Who the player is talking to, until they move, search or talk to another. */
  talking: string | null;
  /** Characters the player has talked to, in meeting order. */
  met: string[];
  /** Every clue the player holds, in the order it came out. */
  held: string[];
  /** Statements taken back, held or not. */
  retracted: string[];
  /** Spots searched, as `searchKey` values, the plain search included. */
  searched: string[];
  /** The saved notebook line of each held clue that has one. */
  lines: NotebookLines;
}

/** A play's outcome for one event. */
export interface ClueGraphStep {
  play: ClueGraphPlay;
  /** Clues the event brought out, riding tells included, in order. */
  revealed: string[];
  /** What the narrator reported that its state did not offer. */
  rejected: string[];
}

/** One available gate: a gated clue whose turn has come. */
export interface AvailableGate {
  id: string;
  /** True when a believable bluff opens it without its `use` clues held. */
  bluffable: boolean;
}

/** Facts given in the opening are held before any action. */
export function openingClues(graph: ClueGraphCase): string[] {
  return Object.keys(graph.clues).filter((id) => graph.clues[id].reached?.by === "opening");
}

export function startPlay(graph: ClueGraphCase): ClueGraphPlay {
  return {
    at: graph.opening.location,
    turns: 0,
    talking: null,
    met: [],
    held: openingClues(graph),
    retracted: [],
    searched: [],
    lines: {},
  };
}

/** The key of a searched spot, or of a location's plain search. */
export function searchKey(location: string, spot?: string): string {
  return JSON.stringify([location, spot ?? null]);
}

export function sourceCharacter(clue: ClueGraphClue): string | null {
  return clue.kind === "evidence" ? null : clue.source.character;
}

/** A character's clues, in file order. */
export function cluesOf(graph: ClueGraphCase, character: string): string[] {
  return Object.keys(graph.clues).filter(
    (id) => sourceCharacter(graph.clues[id]) === character,
  );
}

export function gateOf(clue: ClueGraphClue): ClueGraphGate | null {
  return clue.kind === "statement" && clue.reached.by === "gated"
    ? clue.reached.gate
    : null;
}

/**
 * Tells seen with a statement: they come out with it. A tell's `with` names
 * the statement and holds once it is out, with what `holds` admits; by
 * default, everything, so every tell that may come with it.
 */
export function ridersOf(
  graph: ClueGraphCase,
  statement: string,
  holds: (id: string) => boolean = () => true,
): string[] {
  return Object.keys(graph.clues).filter((id) => {
    const clue = graph.clues[id];
    if (clue.kind !== "tell" || clue.reached.by !== "seen" || clue.reached.with === undefined) return false;
    const condition = clue.reached.with;
    return (
      conditionLeaves(graph, condition).has(statement) &&
      conditionMet(graph, condition, (other) => other === statement || holds(other))
    );
  });
}

export function holds(play: ClueGraphPlay): (id: string) => boolean {
  const held = new Set(play.held);
  return (id) => held.has(id);
}

/**
 * How a held clue reads everywhere after it came out: its saved notebook line.
 * A clue with none (saved before lines were, or not yet out) reads as its fact.
 */
export function lineOf(graph: ClueGraphCase, play: ClueGraphPlay, id: string): string {
  return Object.hasOwn(play.lines, id) ? play.lines[id] : graph.clues[id].fact;
}

/** Held and not taken back. */
export function isLive(play: ClueGraphPlay, id: string): boolean {
  return play.held.includes(id) && !play.retracted.includes(id);
}

/** Whether the clues `holds` admits satisfy a gate's `use`. */
export function useHeld(graph: ClueGraphCase, gate: ClueGraphGate, held: (id: string) => boolean): boolean {
  return gate.use !== undefined && conditionMet(graph, gate.use, held);
}

/** Out: held, or taken back before it was said. */
function outIn(play: ClueGraphPlay): (id: string) => boolean {
  const held = holds(play);
  return (id) => held(id) || play.retracted.includes(id);
}

/**
 * A character's gated clues whose turn has come: not yet out nor taken back,
 * its `after` met on what is out (held, or taken back). A physical gate with `use` also needs those clues held; any other
 * gate is available without them, so a bluff can open it.
 */
export function availableGates(
  graph: ClueGraphCase,
  play: ClueGraphPlay,
  character: string,
): AvailableGate[] {
  const held = holds(play);
  const out: AvailableGate[] = [];
  for (const id of cluesOf(graph, character)) {
    const gate = gateOf(graph.clues[id]);
    if (!gate || held(id) || play.retracted.includes(id)) continue;
    // A statement taken back before it was said still counts as out.
    if (gate.after !== undefined && !conditionMet(graph, gate.after, outIn(play))) continue;
    if (gate.physical && gate.use && !useHeld(graph, gate, held)) continue;
    out.push({ id, bluffable: !gate.physical && gate.use !== undefined });
  }
  return out;
}

/** Not yet out: neither held nor taken back. */
function notOut(play: ClueGraphPlay, id: string): boolean {
  return !play.held.includes(id) && !play.retracted.includes(id);
}

/**
 * A character's secrets: their gated clues not yet out. Unlike
 * `availableGates`, which models the authored route, any of them can open on a
 * line the narrator judges enough (`openRefusal`).
 */
export function secretsOf(graph: ClueGraphCase, play: ClueGraphPlay, character: string): string[] {
  return cluesOf(graph, character).filter((id) => gateOf(graph.clues[id]) !== null && notOut(play, id));
}

/**
 * The clues to bring out so a condition holds, on what is out: none when it
 * already does; for an any-of, the part whose clues cost least, the first on a
 * tie.
 */
function toMeet(
  graph: ClueGraphCase,
  condition: ClueGraphCondition,
  out: (id: string) => boolean,
  cost: (ids: string[]) => number,
): string[] {
  if (conditionMet(graph, condition, out)) return [];
  if (typeof condition === "string")
    return has(graph.conclusions, condition) ? toMeet(graph, graph.conclusions[condition].rule, out, cost) : [condition];
  const { match, parts } = conditionParts(condition);
  const needs = parts.map((part) => toMeet(graph, part, out, cost));
  if (match === "all") return [...new Set(needs.flat())];
  return needs.reduce((best, need) => (cost(need) < cost(best) ? need : best));
}

/**
 * A clue's chain on what `isOut` holds: what its `after` needs not yet out,
 * earliest first, each step planned on the chain so far, then the clue. An
 * any-of takes the part whose chains bring out fewest.
 */
function planChain(graph: ClueGraphCase, isOut: (id: string) => boolean, id: string, visiting: ReadonlySet<string>): string[] {
  if (isOut(id) || visiting.has(id)) return [];
  const inChain = new Set(visiting).add(id);
  const out: string[] = [];
  const now = (clue: string) => isOut(clue) || out.includes(clue);
  const cost = (ids: string[]) => new Set(ids.flatMap((clue) => planChain(graph, now, clue, inChain))).size;
  const after = gateOf(graph.clues[id])?.after;
  if (after !== undefined)
    for (;;) {
      const next = toMeet(graph, after, now, cost).find((clue) => !now(clue) && !inChain.has(clue));
      if (next === undefined) break;
      const steps = planChain(graph, now, next, inChain);
      if (steps.length === 0) break;
      out.push(...steps.filter((clue) => !out.includes(clue)));
    }
  out.push(id);
  return out;
}

/**
 * What a secret brings out when it opens: what its `after` chain needs not
 * yet out, earliest first, then the secret itself (`planChain`).
 */
export function chainOf(graph: ClueGraphCase, play: ClueGraphPlay, id: string): string[] {
  return planChain(graph, outIn(play), id, new Set());
}

/**
 * Whether only real evidence opens a secret: its own gate is physical, or one
 * in the chain it brings out is.
 */
export function needsEvidence(graph: ClueGraphCase, play: ClueGraphPlay, id: string): boolean {
  return chainOf(graph, play, id).some((clue) => gateOf(graph.clues[clue])?.physical === true);
}

/** Evidence required by this secret and any earlier secrets it brings out. */
export function requiredGateUses(graph: ClueGraphCase, play: ClueGraphPlay, id: string): ClueGraphCondition[] {
  return chainOf(graph, play, id).flatMap((clue) => {
    const gate = gateOf(graph.clues[clue]);
    return gate?.require_use && gate.use !== undefined ? [gate.use] : [];
  });
}

/**
 * Why the engine refuses a secret the narrator says a line opened, citing
 * `cited`, or null when it accepts it: the secret must be one this character
 * still holds, every cited clue held, and a physical secret, or one that
 * brings a physical secret out with its chain, needs at least one cited
 * besides the character's own lies.
 * Every required use in the chain must hold on the cited clues. Nothing
 * cited on a nonphysical secret is a judged line or a bluff.
 */
export function openRefusal(
  graph: ClueGraphCase,
  play: ClueGraphPlay,
  character: string,
  id: string,
  cited: string[],
): string | null {
  if (!secretsOf(graph, play, character).includes(id)) return "not a secret this character still holds";
  const unheld = cited.filter((clue) => !play.held.includes(clue));
  if (unheld.length > 0) return `cites clues not held: ${unheld.join(", ")}`;
  if (needsEvidence(graph, play, id) && cited.length === 0) return "a physical secret opened with no held clue cited";
  const used = new Set(cited);
  if (!requiredGateUses(graph, play, id).every((use) => conditionMet(graph, use, (clue) => used.has(clue))))
    return "does not cite the evidence required by the gate";
  // Their own lie is no evidence against them: a physical secret needs a clue besides it.
  const ownLie = (clue: string) => {
    const found = graph.clues[clue];
    return found.kind === "statement" && found.source.character === character && found.truth === false;
  };
  if (needsEvidence(graph, play, id) && cited.every(ownLie)) return "a physical secret opened on the character's own lie alone";
  return null;
}

/** A character's asked clues not yet out and not already taken back. */
export function askable(
  graph: ClueGraphCase,
  play: ClueGraphPlay,
  character: string,
): string[] {
  return cluesOf(graph, character).filter((id) => {
    const clue = graph.clues[id];
    return (
      clue.kind === "statement" &&
      clue.reached.by === "asked" &&
      !play.held.includes(id) &&
      !play.retracted.includes(id)
    );
  });
}

/** A character's tells shown when a subject comes up, not yet shown. */
export function subjectTells(
  graph: ClueGraphCase,
  play: ClueGraphPlay,
  character: string,
): string[] {
  return cluesOf(graph, character).filter((id) => {
    const clue = graph.clues[id];
    return (
      clue.kind === "tell" &&
      clue.reached.by === "seen" &&
      clue.reached.subject !== undefined &&
      !play.held.includes(id)
    );
  });
}

/** The first words a character has not yet said, a line's worth at most, then the tells now due (`dueTells`). */
export function nextFirstWords(
  graph: ClueGraphCase,
  play: ClueGraphPlay,
  character: string,
): string[] {
  const first = cluesOf(graph, character)
    .filter((id) => {
      const clue = graph.clues[id];
      return (
        clue.kind !== "evidence" &&
        clue.reached.by === "first_meeting" &&
        !play.held.includes(id) &&
        !play.retracted.includes(id)
      );
    })
    .slice(0, FIRST_WORDS_PER_LINE);
  return [...first, ...dueTells(graph, play, character)];
}

/**
 * A character's tells seen with statements whose `with` holds on what is
 * held, yet not shown: their statements came out together on one line, so
 * none completed the `with` alone. They are shown on the next line.
 */
function dueTells(graph: ClueGraphCase, play: ClueGraphPlay, character: string): string[] {
  const held = holds(play);
  return cluesOf(graph, character).filter((id) => {
    const clue = graph.clues[id];
    return (
      clue.kind === "tell" &&
      clue.reached.by === "seen" &&
      clue.reached.with !== undefined &&
      !held(id) &&
      conditionMet(graph, clue.reached.with, held)
    );
  });
}

/** Supported conclusions: those whose rule holds over live clues only. */
export function supportedConclusions(
  graph: ClueGraphCase,
  play: ClueGraphPlay,
): string[] {
  const live = (id: string) => isLive(play, id);
  return Object.keys(graph.conclusions).filter((id) =>
    conditionMet(graph, graph.conclusions[id].rule, live),
  );
}

/** The spots of a location the player can see: plain ones, and hidden ones whose pointer is held. */
export function visibleSpots(
  graph: ClueGraphCase,
  play: ClueGraphPlay,
  location: string,
): string[] {
  const held = holds(play);
  return graph.locations[location].spots
    .filter((spot) => spot.revealed_by === undefined || conditionMet(graph, spot.revealed_by, held))
    .map((spot) => spot.name);
}

/** The evidence at a spot, or at the location's plain search; evidence given in the opening is in neither. */
function evidenceAt(
  graph: ClueGraphCase,
  location: string,
  spot: string | undefined,
): string[] {
  return Object.keys(graph.clues).filter((id) => {
    const clue = graph.clues[id];
    return (
      clue.kind === "evidence" &&
      clue.reached?.by !== "opening" &&
      clue.source.location === location &&
      clue.source.spot === spot
    );
  });
}

class Fold {
  readonly play: ClueGraphPlay;
  readonly revealed: string[] = [];
  readonly rejected: string[] = [];

  private readonly graph: ClueGraphCase;

  private readonly notebook: NotebookLines;

  /** What was held before the event: a statement's riders are judged on it, as the narrator was told them. */
  private readonly before: (id: string) => boolean;

  constructor(graph: ClueGraphCase, play: ClueGraphPlay, notebook: NotebookLines = {}) {
    this.graph = graph;
    this.play = structuredClone(play);
    this.notebook = notebook;
    this.before = holds(play);
  }

  give(ids: string[]) {
    for (const id of ids)
      for (const clue of [id, ...ridersOf(this.graph, id, this.before)]) {
        if (this.play.held.includes(clue)) continue;
        this.play.held.push(clue);
        this.revealed.push(clue);
        if (Object.hasOwn(this.notebook, clue)) this.play.lines[clue] = this.notebook[clue];
        const found = this.graph.clues[clue];
        const takes = found.kind === "statement" ? (found.takes_back ?? []) : [];
        for (const target of takes)
          if (!this.play.retracted.includes(target)) this.play.retracted.push(target);
      }
  }

  /** Keeps the reported IDs found in `offered`, and records the rest as rejected. */
  accept(reported: string[] | undefined, offered: string[]): string[] {
    const kept: string[] = [];
    for (const id of new Set(reported ?? []))
      if (offered.includes(id)) kept.push(id);
      else this.rejected.push(id);
    return kept;
  }

  spend(at = this.play.at) {
    this.play.turns += 1;
    this.play.at = at;
    this.play.talking = null;
  }
}

function applyLine(
  graph: ClueGraphCase,
  fold: Fold,
  event: Extract<ClueGraphEvent, { type: "line" }>,
) {
  const { play } = fold;
  if (play.talking !== event.character)
    throw new Error(`A line to "${event.character}" outside a conversation with them`);
  // What the line may open is judged on the play before it was said.
  const before = structuredClone(play);
  const opened = new Set(event.opened ?? []);
  const accepted = [...opened].filter((id) => openRefusal(graph, before, event.character, id, event.cited?.[id] ?? []) === null);
  // A secret another opened one brings out with its chain is not refused.
  const chains = accepted.map((id) => chainOf(graph, before, id));
  for (const id of opened)
    if (!chains.some((chain) => chain.includes(id))) fold.rejected.push(id);
  const asked = fold.accept(event.asked, askable(graph, before, event.character));
  const seen = fold.accept(event.seen, subjectTells(graph, before, event.character));
  fold.give(nextFirstWords(graph, before, event.character));
  fold.give(asked);
  for (const chain of chains) fold.give(chain);
  fold.give(seen);
}

/**
 * Applies one event. Narrator reports the state did not offer are dropped and
 * listed in `rejected`; an event the game could never record throws.
 */
export function applyEvent(
  graph: ClueGraphCase,
  before: ClueGraphPlay,
  event: ClueGraphEvent,
): ClueGraphStep {
  const fold = new Fold(graph, before, event.type === "move" ? {} : event.notebook);
  const { play } = fold;
  switch (event.type) {
    case "move":
      if (!has(graph.locations, event.location))
        throw new Error(`No location "${event.location}"`);
      fold.spend(event.location);
      break;
    case "search": {
      fold.spend();
      // An unknown spot, or a hidden one named before its pointer is held,
      // finds nothing and counts as unsearched.
      if (event.spot !== undefined && !visibleSpots(graph, play, play.at).includes(event.spot))
        break;
      const key = searchKey(play.at, event.spot);
      if (!play.searched.includes(key)) play.searched.push(key);
      fold.give(evidenceAt(graph, play.at, event.spot));
      break;
    }
    case "talk": {
      if (!has(graph.characters, event.character))
        throw new Error(`No character "${event.character}"`);
      if (graph.characters[event.character].location !== play.at)
        throw new Error(`"${event.character}" is not at "${play.at}"`);
      fold.spend();
      play.talking = event.character;
      if (!play.met.includes(event.character)) play.met.push(event.character);
      fold.give(nextFirstWords(graph, play, event.character));
      break;
    }
    case "line":
      applyLine(graph, fold, event);
      break;
  }
  return { play, revealed: fold.revealed, rejected: fold.rejected };
}

/** Folds every event from the opening. */
export function replay(graph: ClueGraphCase, events: ClueGraphEvent[]): ClueGraphPlay {
  return events.reduce(
    (play, event) => applyEvent(graph, play, event).play,
    startPlay(graph),
  );
}
