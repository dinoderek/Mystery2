// What a clue-graph game sends the notebook beyond its clues: each clue's saved
// line, the leads, where the player can search, which clues were taken back,
// and what kind each clue is. All of it is derived from the saved events, so a
// resumed game shows what the live game showed. Nothing here says whether a
// statement was true, or carries a rule or a gate's words.

import type { NotebookLead, NotebookLink, RevealedClue, SearchSpot } from "../../../shared/src/mystery-api-contracts.ts";
import type { ClueGraphCase } from "../../../shared/src/clue-graph-schema.ts";
import { clueGraphEvents } from "./history.ts";
import { currentLeads, replayNotebook } from "./leads.ts";
import { searchKey, visibleSpots } from "./play.ts";

interface HistoryRow {
  payload?: Record<string, unknown> | null;
}

export interface NotebookMarks {
  leads: NotebookLead[];
  /** Where the player can search now, and whether each was searched. */
  search_spots: SearchSpot[];
  /** Every clue the player holds that was taken back; a statement not yet heard is never named. */
  taken_back: string[];
  /** Each held clue's notebook line, as the narrator wrote it when it came out. */
  lines: Record<string, string>;
  /** Earned links by held clue, including clues with none. */
  clue_links: Record<string, NotebookLink[]>;
}

/**
 * The marks after the last row of a history. A lead is new on the turn it
 * appears: against the play before the last row when that row was a clue-graph
 * turn, none when it was not, and all of them before anything has been played.
 */
export function notebookMarks(graph: ClueGraphCase, history: HistoryRow[]): NotebookMarks {
  const events = clueGraphEvents(history);
  const last = history.at(-1);
  const lastWasTurn = last !== undefined && clueGraphEvents([last]).length > 0;
  const { play, before, entries } = replayNotebook(graph, events);
  const leads = currentLeads(graph, play);
  const known = new Set(
    events.length === 0
      ? []
      : (lastWasTurn ? currentLeads(graph, before) : leads).map((lead) => lead.key),
  );
  return {
    leads: leads.map((lead) => ({ ...lead, new: !known.has(lead.key) })),
    search_spots: [null, ...visibleSpots(graph, play, play.at)].map((spot) => ({
      spot,
      searched: play.searched.includes(searchKey(play.at, spot ?? undefined)),
    })),
    taken_back: play.retracted.filter((id) => play.held.includes(id)),
    lines: Object.fromEntries(entries.map((clue) => [clue.id, clue.text])),
    clue_links: Object.fromEntries(entries.map((clue) => [clue.id, clue.links])),
  };
}

/**
 * The notebook's records with what the player is shown of each: its saved
 * line, kind, retraction mark and links.
 */
export function markClues<T extends { id: string; text: string }>(
  graph: ClueGraphCase,
  records: T[],
  marks: Pick<NotebookMarks, "taken_back" | "lines" | "clue_links">,
): Array<T & Pick<RevealedClue, "kind" | "taken_back" | "links">> {
  return records.map((record) => ({
    ...record,
    text: Object.hasOwn(marks.lines, record.id) ? marks.lines[record.id] : record.text,
    kind: graph.clues[record.id].kind,
    taken_back: marks.taken_back.includes(record.id),
    links: Object.hasOwn(marks.clue_links, record.id) ? marks.clue_links[record.id] : [],
  }));
}

/** A link is new when this turn discovered either of its held ends. */
export function completesNotebookLink(
  revealed: ReadonlyArray<{ id: string }>,
  links: NotebookMarks["clue_links"],
): boolean {
  if (revealed.length === 0) return false;
  const fresh = new Set(revealed.map((clue) => clue.id));
  return Object.entries(links).some(([id, relations]) =>
    relations.some(({ to }) => fresh.has(id) || to.some((target) => fresh.has(target))),
  );
}
