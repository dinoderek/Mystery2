// Shared reading of the runtime's persisted game_events rows.
//
// Both evaluation subjects are built from the same event shape
// (event_type/actor/narration/payload): the trace pipeline reads rows straight
// out of the game database, and a runtime-harness case authors the same shape as
// its fixed `given.history`. The mapping from an event to (a) the AI role that
// produced it and (b) the clue ids it revealed therefore has to be identical on
// both sides, so it lives here rather than in either harness.
//
// Sibling of evaluation/lib/readability.ts — the other module shared across
// harnesses.

import { ACCUSE_FAILED, ACCUSE_RESOLVED, CASE_QUESTION } from "../../packages/game-engine/src/accusations.ts";
import { AGE_CHANGE_EVENT_TYPE, NO_TURN_EVENT_TYPE } from "../../packages/shared/src/mystery-api-contracts.ts";

/** A round inside the accusation, in games recorded before each accusation was one shot. */
export const LEGACY_ACCUSE_ROUND = "accuse_round";

// A refused line, `help` and a change of age are saved as events of their own,
// so a resumed game shows them. They are not something the game master did:
// every reader that follows the game master's play takes its events through
// this, so its output is the same with or without them.
/** A game event as the trace stores it and a case writes it: the fields the readers below use. */
export interface GameEventLike {
  event_type: string;
  payload?: Record<string, unknown> | null;
  narration?: string;
  clues_revealed?: string[];
}

export function playedEvents<T extends GameEventLike>(events: readonly T[]): T[] {
  return events.filter((event) => event.event_type !== NO_TURN_EVENT_TYPE && event.event_type !== AGE_CHANGE_EVENT_TYPE);
}

// Maps a persisted event_type to the AI role whose context builder applies.
// Event types with no game-master AI role (e.g. the opening "start" block) map
// to null and get a turn record without a reconstructed context.
//
// Note: "move" is an internal label for selecting buildMoveContext, which stamps
// its context with role_name "ambience" (the arrival narration role); "move"
// reads more clearly in turn records and judge projections, and never reaches a
// builder as a role string.
export const EVENT_ROLE: Readonly<Record<string, string>> = {
  move: "move",
  search: "search",
  talk: "talk_start",
  ask: "talk_conversation",
  end_talk: "talk_end",
  accuse_start: "accusation_start",
  [ACCUSE_FAILED]: "accusation_judge",
  [LEGACY_ACCUSE_ROUND]: "accusation_judge",
  [ACCUSE_RESOLVED]: "accusation_judge",
  [CASE_QUESTION]: "graph_case_question",
};

/**
 * Whether a turn tells the truth: only a won closing scene and the questions
 * answered after it. Everything before, the judge's lines included, and a lost
 * ending, which opens with the judge's last ruling and must keep the answer,
 * are judged by spoiler-sensitive checks like any other turn. `judgeResult` is
 * the event's saved `judge_result`.
 */
export function tellsTheTruth(eventType: string, judgeResult: unknown): boolean {
  if (eventType === CASE_QUESTION) return true;
  return eventType === ACCUSE_RESOLVED && judgeResult === "win";
}

export function readField(payload: Record<string, unknown> | null | undefined, key: string): string | null {
  if (!payload || typeof payload !== "object") return null;
  const value = payload[key];
  return typeof value === "string" && value.length > 0 ? value : null;
}

export function readStringArray(payload: Record<string, unknown> | null | undefined, key: string): string[] {
  if (!payload || typeof payload !== "object") return [];
  const value = payload[key];
  if (!Array.isArray(value)) return [];
  return value.filter((v): v is string => typeof v === "string" && v.trim().length > 0);
}

// The clue ids revealed by a single event THIS TURN. The runtime persists
// reveals differently per event type, and conflating them double-counts:
//   - `search` stores this turn's single find in payload.revealed_clue_id;
//     its payload.revealed_clue_ids is the CUMULATIVE list of everything
//     revealed in that location so far (`turn/resolve-clue-graph.ts` in the engine), NOT a per-turn
//     delta — using it as a delta makes clue-accounting false-fail.
//   - `ask` stores this turn's reveals as the payload.revealed_clue_ids array
//     (`turn/resolve-talk.ts` in the engine).
// The clues_revealed column is never written by the runtime; we honor it only
// as a fallback for legacy/seeded rows on non-search/ask events.
export function revealedClueIdsForEvent(event: GameEventLike): string[] {
  const payload = event.payload ?? null;
  if (event.event_type === "search") {
    const single = readField(payload, "revealed_clue_id");
    return single ? [single] : [];
  }
  if (event.event_type === "ask" || (event.event_type === "start" && Array.isArray(payload?.revealed_clue_ids))) {
    return readStringArray(payload, "revealed_clue_ids");
  }
  // A clue-graph greeting hands out a character's first words.
  if (event.event_type === "talk" && payload?.clue_graph !== undefined) {
    return readStringArray(payload, "revealed_clue_ids");
  }
  return (event.clues_revealed ?? []).filter(
    (id) => typeof id === "string" && id.length > 0,
  );
}

// The notebook lines a clue-graph turn saved, by clue id: what the player keeps
// for each clue it brought out. Null for any other turn.
export function notebookLinesForEvent(event: GameEventLike): Record<string, string> | null {
  const recorded = event.payload?.clue_graph;
  const notebook = typeof recorded === "object" && recorded !== null ? (recorded as { notebook?: unknown }).notebook : undefined;
  if (typeof notebook !== "object" || notebook === null || Array.isArray(notebook)) return null;
  const lines = Object.entries(notebook).filter((entry): entry is [string, string] => typeof entry[1] === "string");
  return lines.length > 0 ? Object.fromEntries(lines) : null;
}

/** A secret a talk line opened, with the held clues the reply cited for it: none for a bluff or a plain line. */
export interface OpenedSecret {
  id: string;
  cited: string[];
}

/** A lie a character told of their own on a talk line, with their reason for it. */
export interface ToldLie {
  says: string;
  why: string;
}

/** What a talk line reported beyond its clues: the secrets it opened and the lies told. Each only when present. */
export interface TalkReports {
  opened?: OpenedSecret[];
  lies?: ToldLie[];
}

/** The lies in a reply's or a saved event's `lies`, each with both its words and its reason. */
export function readLies(value: unknown): ToldLie[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry: { says?: unknown; why?: unknown } | null) =>
    typeof entry?.says === "string" && typeof entry.why === "string" ? [{ says: entry.says, why: entry.why }] : [],
  );
}

/** Only the reports a line made, so a turn without any carries neither field. */
export function talkReports(opened: OpenedSecret[], lies: ToldLie[]): TalkReports {
  return { ...(opened.length > 0 ? { opened } : {}), ...(lies.length > 0 ? { lies } : {}) };
}

// A saved talk line's reports: the secrets its `clue_graph` line event opened,
// each with the clues it `cited` (saved only for those that cited any), and
// the lies kept in `payload.lies`. Empty for any other event.
export function talkReportsForEvent(event: GameEventLike): TalkReports {
  const payload = event.payload ?? null;
  const recorded = payload?.clue_graph as { type?: unknown; opened?: unknown; cited?: unknown } | undefined;
  const line = typeof recorded === "object" && recorded !== null && recorded.type === "line" ? recorded : null;
  const cited = line && typeof line.cited === "object" && line.cited !== null ? (line.cited as Record<string, unknown>) : {};
  const opened = line ? readStringArray(line as Record<string, unknown>, "opened").map((id) => ({ id, cited: readStringArray(cited, id) })) : [];
  return talkReports(opened, readLies(payload?.lies));
}

/** Whether the narrator wrote this event: the engine records its model then. */
export function isNarrated(event: { model?: string | null }): boolean {
  return typeof event.model === "string" && event.model.length > 0;
}

/** A narration part as a stored event holds it. */
export interface StoredPart {
  text?: unknown;
  speaker?: { kind?: unknown } | null;
}

/**
 * The parts of an event the narrator wrote: its parts less the lines the game
 * adds itself (a search's spot list), or null for an event stored without parts.
 */
export function narratorParts(event: { narration_parts?: unknown }): StoredPart[] | null {
  const parts = event.narration_parts;
  if (!Array.isArray(parts) || parts.length === 0) return null;
  return (parts as StoredPart[]).filter((part) => part?.speaker?.kind !== "system");
}

/** What the narrator wrote in an event, its parts joined; its narration when it has no parts. */
export function narratorText(event: { narration?: string | null; narration_parts?: unknown }): string {
  const parts = narratorParts(event);
  if (parts === null) return (event.narration ?? "").trim();
  return parts
    .map((part) => (typeof part.text === "string" ? part.text.trim() : ""))
    .filter((text) => text.length > 0)
    .join("\n\n");
}

// The age a narrated event was written at, as the engine recorded it in its
// payload. Each turn is judged at its own: the reader's age can change between
// two turns, and the case has none. A game recorded before events carried it
// (an old trace) is refused by name rather than judged at a guessed age.
export function readingAgeOf(event: Pick<GameEventLike, "event_type" | "payload"> & { sequence?: number }): number {
  const age = event.payload?.reading_age;
  if (typeof age === "number" && Number.isInteger(age)) return age;
  const which = event.sequence === undefined ? event.event_type : `${event.sequence} (${event.event_type})`;
  throw new Error(
    `event ${which} has no reading_age: it was recorded before narrated events carried the age they were written at, so it cannot be judged`,
  );
}
