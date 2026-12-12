// What the narrator is given to play a clue-graph character for one line:
// derived from the graph and the play, never authored.

import { conditionLeaves, conditionMet, conditionParts, has } from "../../../shared/src/clue-graph-reach.ts";
import type { ClueGraphCase, ClueGraphCondition, ClueGraphGate } from "../../../shared/src/clue-graph-schema.ts";
import {
  askable,
  chainOf,
  cluesOf,
  gateOf,
  holds,
  lineOf,
  needsEvidence,
  nextFirstWords,
  requiredGateUses,
  ridersOf,
  secretsOf,
  subjectTells,
  type ClueGraphPlay,
} from "./play.ts";

/** A tell that comes out with a statement: its ID, for the notebook, and what is seen. */
export interface Rider {
  id: string;
  does: string;
  names_spot?: NamedSpot;
}

/** The hidden spot a pointer clue shows: the narrator names it when it words the clue. */
export interface NamedSpot {
  spot: string;
  location: string;
}

/** A clue that would plainly open a secret, shown or its point made. */
export interface OpenerClue {
  id: string;
  text: string;
  held: boolean;
}

/** A named inference: the point the clues in `from` make together, used by making it or showing them. */
export interface OpenerInference {
  inference: string;
  from: OpenerShow;
}

/** Clues that would plainly do it: `any` one of them, or `all`; an entry may be an inference or a nested group. */
export interface OpenerShow {
  match: "any" | "all";
  clues: Array<OpenerClue | OpenerInference | OpenerShow>;
}

/** Every clue a show names, through its inferences and groups, in order. */
export function showClues(show: OpenerShow | undefined): OpenerClue[] {
  return (show?.clues ?? []).flatMap((entry) =>
    "inference" in entry ? showClues(entry.from) : "match" in entry ? showClues(entry) : [entry],
  );
}

/** What would plainly open a secret: its authored `use` and `line`. */
export interface GateOpener {
  /** Its `use`, shown or its points made. */
  show?: OpenerShow;
  /** A line of questioning, in words. */
  line?: string;
  /** A gate with only `after`, whose chain is out: a plain question for the truth. */
  asked_plainly?: true;
}

/** A clue a secret brings out ahead of it: an earlier one of its chain, not yet out. */
export interface ChainEntry {
  id: string;
  says: string;
  names_spot?: NamedSpot;
  with: Rider[];
  /** Earlier statements it takes back. */
  takes_back: string[];
}

/** A secret not yet out: what it says, why it is kept, and what would plainly break it. */
export interface TalkSecret {
  id: string;
  says: string;
  names_spot?: NamedSpot;
  /** Tells shown with it. */
  with: Rider[];
  /** Earlier statements it takes back. */
  takes_back: string[];
  /** Why they hide it: the reasons for the statements it takes back. */
  hidden_because?: string[];
  /** What would plainly break it: what is enough, not the only way. */
  plainly_opens_on: GateOpener;
  /** Only real evidence, a held clue cited, opens it, as its gate or one in its chain is physical: never a bluff or words alone. */
  physical: boolean;
  /** Evidence the investigator must use and the narrator must cite. */
  required_evidence?: OpenerShow;
  /** Earlier secrets it comes after, not yet out: they come out with it, first. */
  brings_out: ChainEntry[];
}

/** A clue the investigator holds, as their notebook line. */
export interface HeldClue {
  id: string;
  line: string;
  taken_back?: true;
}

export interface ClueGraphTalkState {
  character: string;
  /** First words not yet said: this line's share. */
  says_first: Array<{ id: string; says: string; names_spot?: NamedSpot; with: Rider[] }>;
  /** Tells shown this line whatever is said: their statements came out together on one line (`dueTells`). */
  shows_now: Array<{ id: string; does: string; names_spot?: NamedSpot }>;
  answers_if_asked: Array<{ id: string; says: string; names_spot?: NamedSpot; with: Rider[] }>;
  secrets: TalkSecret[];
  /** Tells shown when a subject comes up. */
  shows_when: Array<{ id: string; subject: string; does: string; names_spot?: NamedSpot }>;
  /** The character's statements so far, in the order said, as their notebook lines read. A lie still standing says why they tell it. */
  story_so_far: Array<{ says: string; taken_back: boolean; lie_because?: string }>;
  /** What the character's tells have already shown. */
  established: string[];
  /** What the investigator holds, everyone's clues, as their notebook lines. */
  held: HeldClue[];
  /** Whether they have something to hide, and so may tell a new lie (`hasSomethingToHide`). */
  may_lie: boolean;
}

/**
 * How the narrator is handed a clue: a held one as its saved notebook line, so
 * wording does not drift; one not yet out as its fact, to word.
 */
function text(graph: ClueGraphCase, play: ClueGraphPlay, id: string): string {
  return lineOf(graph, play, id);
}

/**
 * The hidden spot a clue shows when it comes out: one whose `revealed_by`
 * names it and holds once it is out, on what `held` admits, and not before.
 */
export function namedSpotOf(graph: ClueGraphCase, id: string, held: (id: string) => boolean): NamedSpot | undefined {
  const withIt = (other: string) => other === id || held(other);
  for (const place of Object.values(graph.locations)) {
    const spot = place.spots.find(
      ({ revealed_by: pointer }) =>
        pointer !== undefined &&
        conditionLeaves(graph, pointer).has(id) &&
        conditionMet(graph, pointer, withIt) &&
        !conditionMet(graph, pointer, held),
    );
    if (spot) return { spot: spot.name, location: place.name };
  }
  return undefined;
}

/**
 * A pointer's spot, as an entry's optional field, judged on what is held and
 * what comes out before it in the same batch (`before`).
 */
function spotField(graph: ClueGraphCase, play: ClueGraphPlay, id: string, before: string[] = []): { names_spot?: NamedSpot } {
  const held = holds(play);
  const named = namedSpotOf(graph, id, (other) => held(other) || before.includes(other));
  return named ? { names_spot: named } : {};
}

/** The tells that come out with a statement, after what comes out before it (`before`). */
function riders(graph: ClueGraphCase, play: ClueGraphPlay, id: string, before: string[] = []): Rider[] {
  const held = holds(play);
  return ridersOf(graph, id, held).filter((rider) => !held(rider)).map((rider) => ({
    id: rider,
    does: text(graph, play, rider),
    ...spotField(graph, play, rider, [...before, id]),
  }));
}

/** Each entry of a batch with what comes out before it: earlier entries and their riders. */
function inBatch(graph: ClueGraphCase, play: ClueGraphPlay, ids: string[]): Array<{ id: string; before: string[] }> {
  const out: string[] = [];
  return ids.map((id) => {
    const before = [...out];
    out.push(id, ...ridersOf(graph, id, holds(play)));
    return { id, before };
  });
}

/** A condition as what would plainly do it: each clue with whether it is held, each named inference with its text. */
function showOf(graph: ClueGraphCase, play: ClueGraphPlay, condition: ClueGraphCondition): OpenerShow {
  const held = holds(play);
  const entry = (part: ClueGraphCondition): OpenerShow["clues"][number] => {
    if (typeof part !== "string") return showOf(graph, play, part);
    if (has(graph.conclusions, part))
      return { inference: graph.conclusions[part].text, from: showOf(graph, play, graph.conclusions[part].rule) };
    return { id: part, text: text(graph, play, part), held: held(part) };
  };
  if (typeof condition === "string") return { match: "any", clues: [entry(condition)] };
  const { match, parts } = conditionParts(condition);
  return { match, clues: parts.map(entry) };
}

function openerOf(graph: ClueGraphCase, play: ClueGraphPlay, gate: ClueGraphGate, chainOut: boolean): GateOpener {
  const opener: GateOpener = {};
  if (gate.use) opener.show = showOf(graph, play, gate.use);
  if (gate.line) opener.line = gate.line.text;
  if (!gate.use && !gate.line && chainOut) opener.asked_plainly = true;
  return opener;
}

function takesBack(graph: ClueGraphCase, id: string): string[] {
  const clue = graph.clues[id];
  return clue.kind === "statement" ? (clue.takes_back ?? []) : [];
}

/** The reasons for the lies a secret takes back: why it is kept. */
function hiddenBecause(graph: ClueGraphCase, id: string): { hidden_because?: string[] } {
  const reasons = takesBack(graph, id).flatMap((target) => {
    const clue = graph.clues[target];
    return clue.kind === "statement" && clue.why ? [clue.why] : [];
  });
  return reasons.length > 0 ? { hidden_because: reasons } : {};
}

function secretOf(graph: ClueGraphCase, play: ClueGraphPlay, id: string): TalkSecret {
  const gate = gateOf(graph.clues[id])!;
  const chain = inBatch(graph, play, chainOf(graph, play, id));
  const earlier = chain.slice(0, -1).map((entry) => entry.id);
  const own = chain[chain.length - 1].before;
  const required = requiredGateUses(graph, play, id);
  return {
    id,
    says: text(graph, play, id),
    ...spotField(graph, play, id, own),
    with: riders(graph, play, id, own),
    takes_back: takesBack(graph, id).map((target) => text(graph, play, target)),
    ...hiddenBecause(graph, id),
    plainly_opens_on: openerOf(graph, play, gate, earlier.length === 0),
    physical: needsEvidence(graph, play, id),
    ...(required.length > 0 ? { required_evidence: showOf(graph, play, { all: required }) } : {}),
    brings_out: chain.slice(0, -1).map(({ id: entry, before }) => ({
      id: entry,
      says: text(graph, play, entry),
      ...spotField(graph, play, entry, before),
      with: riders(graph, play, entry, before),
      takes_back: takesBack(graph, entry).map((target) => text(graph, play, target)),
    })),
  };
}

/** A statement said so far, and why they tell it while it is a lie that stands. */
function saidEntry(graph: ClueGraphCase, play: ClueGraphPlay, id: string): ClueGraphTalkState["story_so_far"][number] {
  const clue = graph.clues[id];
  const takenBack = play.retracted.includes(id);
  const lie = clue.kind === "statement" && !clue.truth && !takenBack && clue.why ? { lie_because: clue.why } : {};
  return { says: text(graph, play, id), taken_back: takenBack, ...lie };
}

/**
 * Whether a character has something to hide: a secret not yet out, or one of
 * their false statements not taken back. Only such a character may tell a new
 * lie; one with nothing to hide has no reason to.
 */
export function hasSomethingToHide(graph: ClueGraphCase, play: ClueGraphPlay, character: string): boolean {
  if (secretsOf(graph, play, character).length > 0) return true;
  return cluesOf(graph, character).some((id) => {
    const clue = graph.clues[id];
    return clue.kind === "statement" && !clue.truth && !play.retracted.includes(id);
  });
}

/** The whole talk input for one character on this line, besides personality and reading level. */
export function talkState(
  graph: ClueGraphCase,
  play: ClueGraphPlay,
  character: string,
): ClueGraphTalkState {
  const mine = new Set(cluesOf(graph, character));
  const held = holds(play);
  const said = play.held.filter((id) => mine.has(id));
  const first = nextFirstWords(graph, play, character);
  const due = (id: string) => {
    const clue = graph.clues[id];
    return clue.kind === "tell" && clue.reached.by === "seen";
  };
  // The fold gives first words, then due tells, in this order.
  const batch = inBatch(graph, play, first);
  return {
    character,
    says_first: batch.filter(({ id }) => !due(id)).map(({ id, before }) => ({
      id,
      says: text(graph, play, id),
      ...spotField(graph, play, id, before),
      with: riders(graph, play, id, before),
    })),
    shows_now: batch
      .filter(({ id }) => due(id))
      .map(({ id, before }) => ({ id, does: graph.clues[id].fact, ...spotField(graph, play, id, before) })),
    answers_if_asked: askable(graph, play, character).map((id) => ({
      id,
      says: graph.clues[id].fact,
      ...spotField(graph, play, id),
      with: riders(graph, play, id),
    })),
    secrets: secretsOf(graph, play, character)
      .filter((id) => requiredGateUses(graph, play, id).every((use) => conditionMet(graph, use, held)))
      .map((id) => secretOf(graph, play, id)),
    shows_when: subjectTells(graph, play, character).map((id) => {
      const clue = graph.clues[id];
      const subject = clue.kind === "tell" && clue.reached.by === "seen" ? clue.reached.subject : "";
      return { id, subject: subject ?? "", does: clue.fact, ...spotField(graph, play, id) };
    }),
    story_so_far: said
      .filter((id) => graph.clues[id].kind === "statement")
      .map((id) => saidEntry(graph, play, id)),
    established: said
      .filter((id) => graph.clues[id].kind === "tell")
      .map((id) => text(graph, play, id)),
    held: play.held.map((id) => ({
      id,
      line: text(graph, play, id),
      ...(play.retracted.includes(id) ? { taken_back: true as const } : {}),
    })),
    may_lie: hasSomethingToHide(graph, play, character),
  };
}
