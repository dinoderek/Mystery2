// What the player is shown of a clue-graph case: the notebook and the leads.
// A lead names who or where, never what to say or which way a clue cuts, and
// the notebook never shows a conclusion.

import { gateOpens } from "../../../shared/src/clue-graph-reach.ts";
import { AUTHORED_LINK_FIELDS, type ClueGraphCase } from "../../../shared/src/clue-graph-schema.ts";
import type { NotebookLink } from "../../../shared/src/mystery-api-contracts.ts";
import {
  applyEvent,
  askable,
  availableGates,
  chainOf,
  gateOf,
  holds,
  lineOf,
  nextFirstWords,
  openRefusal,
  searchKey,
  startPlay,
  supportedConclusions,
  visibleSpots,
  type ClueGraphEvent,
  type ClueGraphPlay,
} from "./play.ts";

export interface ClueGraphLead {
  /** Stable across turns: what a lead is, apart from its wording. */
  key: string;
  text: string;
  /** True on the turn the lead first appears. */
  new: boolean;
}

export interface NotebookEntry {
  id: string;
  kind: "evidence" | "statement" | "tell";
  text: string;
  /** Who said or did it, or where it was found. */
  from: string;
  taken_back: boolean;
}

interface LinkedNotebookEntry extends NotebookEntry {
  links: NotebookLink[];
}

const authoredLinkKind = { confirms: "backed_up_by", contradicts: "doesnt_fit" } as const;

function fromLabel(graph: ClueGraphCase, id: string): string {
  const clue = graph.clues[id];
  if (clue.kind !== "evidence") return graph.characters[clue.source.character].name;
  const place = graph.locations[clue.source.location].name;
  return clue.source.spot ? `${place}: ${clue.source.spot}` : place;
}

/** Held clues in the order found, each as its saved line; a statement taken back says so. */
function heldClues(graph: ClueGraphCase, play: ClueGraphPlay): NotebookEntry[] {
  return play.held
    .map((id) => ({
      id,
      kind: graph.clues[id].kind,
      text: lineOf(graph, play, id),
      from: fromLabel(graph, id),
      taken_back: play.retracted.includes(id),
    }));
}

export function notebook(graph: ClueGraphCase, play: ClueGraphPlay): NotebookEntry[];
export function notebook(
  graph: ClueGraphCase,
  play: ClueGraphPlay,
  citedBy: ReadonlyMap<string, string[]>,
): LinkedNotebookEntry[];
export function notebook(
  graph: ClueGraphCase,
  play: ClueGraphPlay,
  citedBy?: ReadonlyMap<string, string[]>,
): NotebookEntry[] {
  const entries = heldClues(graph, play);
  if (!citedBy) return entries;
  const links = new Map(play.held.map((id) => [id, [] as NotebookLink[]]));
  addRetractions(graph, play, citedBy, links);
  addAuthoredLinks(graph, links);
  return entries.map((clue) => ({ ...clue, links: links.get(clue.id) ?? [] }));
}

function addRetractions(
  graph: ClueGraphCase,
  play: ClueGraphPlay,
  citedBy: ReadonlyMap<string, string[]>,
  links: Map<string, NotebookLink[]>,
) {
  const retracted = new Set(play.retracted);
  for (const id of play.held) {
    const clue = graph.clues[id];
    if (clue.kind !== "statement") continue;
    for (const target of clue.takes_back ?? []) {
      const relations = links.get(target);
      if (!relations || !retracted.has(target)) continue;
      addTargets(relations, "taken_back_by", [id]);
      addTargets(relations, "broken_by", (citedBy.get(id) ?? []).filter((cited) => links.has(cited)));
    }
  }
}

function addAuthoredLinks(graph: ClueGraphCase, links: Map<string, NotebookLink[]>) {
  for (const [id, from] of links) {
    for (const field of AUTHORED_LINK_FIELDS) {
      for (const target of graph.clues[id][field] ?? []) {
        const to = links.get(target);
        if (!to) continue;
        addTargets(from, authoredLinkKind[field], [target]);
        addTargets(to, authoredLinkKind[field], [id]);
      }
    }
  }
}

function addTargets(links: NotebookLink[], kind: NotebookLink["kind"], targets: string[]) {
  if (targets.length === 0) return;
  const link = links.find((entry) => entry.kind === kind);
  if (link) link.to = [...new Set([...link.to, ...targets])];
  else links.push({ kind, to: [...new Set(targets)] });
}

/** Replay the notebook with the citations of the root that first gave each chain clue. */
export function replayNotebook(graph: ClueGraphCase, events: ClueGraphEvent[]) {
  let play = startPlay(graph);
  let before = play;
  const citedBy = new Map<string, string[]>();
  for (const event of events) {
    before = play;
    const step = applyEvent(graph, before, event);
    play = step.play;
    if (event.type !== "line" || step.revealed.length === 0) continue;
    const revealed = new Set(step.revealed);
    for (const root of new Set(event.opened)) {
      const cited = event.cited?.[root] ?? [];
      if (openRefusal(graph, before, event.character, root, cited) !== null) continue;
      for (const id of chainOf(graph, before, root)) {
        if (revealed.has(id) && !citedBy.has(id)) citedBy.set(id, cited);
      }
    }
  }
  return { play, before, entries: notebook(graph, play, citedBy) };
}

/**
 * Whether a met character has something the player can get now: first words
 * not yet said, an answer not yet asked for (which needs nothing held), or an
 * available gate that what is held opens (its clues, its hinting tell, or a
 * plain question).
 */
function mayKnowMore(graph: ClueGraphCase, play: ClueGraphPlay, character: string): boolean {
  const held = holds(play);
  if (nextFirstWords(graph, play, character).length > 0) return true;
  if (askable(graph, play, character).length > 0) return true;
  return availableGates(graph, play, character).some(
    // Availability has settled `after`; what is left is whether what is held opens it.
    ({ id }) => gateOpens(graph, { ...gateOf(graph.clues[id])!, after: undefined }, held) !== null,
  );
}

/** The leads on this play, unmarked. */
export function currentLeads(graph: ClueGraphCase, play: ClueGraphPlay): Omit<ClueGraphLead, "new">[] {
  const leads: Omit<ClueGraphLead, "new">[] = [];
  for (const [id, character] of Object.entries(graph.characters)) {
    if (!play.met.includes(id))
      leads.push({ key: `meet:${id}`, text: `You have not talked to ${character.name} yet.` });
    else if (mayKnowMore(graph, play, id))
      leads.push({ key: `talk:${id}`, text: `${character.name} may know more.` });
  }
  for (const [id, location] of Object.entries(graph.locations)) {
    const visible = visibleSpots(graph, play, id);
    for (const spot of location.spots) {
      if (spot.revealed_by === undefined || !visible.includes(spot.name)) continue;
      if (play.searched.includes(searchKey(id, spot.name))) continue;
      leads.push({
        key: `spot:${searchKey(id, spot.name)}`,
        text: `Something new to search at ${location.name}: ${spot.name}.`,
      });
    }
  }
  return leads;
}

/** Everything the engine derives from a clue-graph case and its events. */
export interface ClueGraphDerived {
  play: ClueGraphPlay;
  notebook: LinkedNotebookEntry[];
  /** Marked new against the play before the last event. */
  leads: ClueGraphLead[];
  /** Never shown to the player. */
  conclusions: string[];
}

export function deriveClueGraph(graph: ClueGraphCase, events: ClueGraphEvent[]): ClueGraphDerived {
  const { play, before, entries } = replayNotebook(graph, events);
  const previousLeads =
    events.length === 0
      ? new Set<string>()
      : new Set(currentLeads(graph, before).map((lead) => lead.key));
  return {
    play,
    notebook: entries,
    leads: currentLeads(graph, play).map((lead) => ({ ...lead, new: !previousLeads.has(lead.key) })),
    conclusions: supportedConclusions(graph, play),
  };
}
