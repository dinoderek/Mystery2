// Lore: the small things the narrator made up and told, kept so a later turn
// tells them the same way (`docs/ai-runtime.md`). A talk or search reply may
// carry up to `LORE_PER_TURN` entries, each tied to a place or a person of the
// case; the turn saves those it keeps in its event's `payload.lore`, and every
// later talk, search, farewell and arrival is handed the session's lore that
// applies.
// Beside it, `payload.lies` keeps the lies a character made up: never told as
// lore, they are handed back only to that character's later lines, as untrue.
// Pure: the turn, the prompt builders and the eval harness all read it.

import type { ClueGraphCase } from "../../../shared/src/clue-graph-schema.ts";

/** At most this many entries a turn. */
export const LORE_PER_TURN = 4;
/** At most this many words in an entry's fact. */
export const LORE_FACT_WORDS = 40;
/** At most this many entries handed to one turn, the newest kept. */
export const LORE_IN_CONTEXT = 20;

/** How every narrator is told the lore it is handed. */
export const LORE_LABEL = "lore: details already told in this game. Repeat them the same way; never contradict them.";

/** What a talk or search reply returns as lore, `{{lore_about}}` naming what it may be about. */
export const LORE_RULE = `Anything you make up and tell on this turn that is worth keeping goes in lore, so that it is told the same way later. At most ${LORE_PER_TURN} entries, each one fact of ${LORE_FACT_WORDS} words or fewer, about {{lore_about}}. Lore goes in no notebook. Nothing made up: [].`;

/** One invented detail, about a location or a character of the case, by id. */
export interface LoreEntry {
  about: { location?: string; character?: string };
  fact: string;
}

/** A lore entry as a narrator is handed it: who or what it is about, by name. */
export interface ToldLore {
  about: string;
  fact: string;
}

/** A lie a character made up on a talk line: what they claimed, and why. */
export interface TalkLie {
  says: string;
  why: string;
}

/** A lie as a turn saves it, in `payload.lies`: whose it is, by id. */
export interface SavedLie extends TalkLie {
  character: string;
}

export type LoreDropReason = "no_fact" | "names_nothing" | "unknown_id" | "too_long" | "over_count";

export interface LoreDrop {
  entry: LoreEntry;
  reason: LoreDropReason;
}

function wordCount(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

/**
 * The id an `about` value names: the id itself, or the name in any case, or
 * else the one id whose id or name reads as the same words (`words`). Two that
 * read the same ("Mr. Thorne", "Mrs. Thorne") name neither.
 */
function resolveId(names: Record<string, { name: string }>, value: string): string | null {
  if (Object.hasOwn(names, value)) return value;
  const ids = Object.keys(names);
  const exact = ids.filter((id) => names[id].name.trim().toLowerCase() === value.trim().toLowerCase());
  if (exact.length === 1) return exact[0];
  const wanted = words(value).join(" ");
  if (wanted.length === 0) return null;
  const read = ids.filter((id) => words(id).join(" ") === wanted || words(names[id].name).join(" ") === wanted);
  return read.length === 1 ? read[0] : null;
}

/**
 * The entries a turn keeps, with each one it drops and why. An entry keeps
 * when it has a fact of at most `LORE_FACT_WORDS` words and every id its
 * `about` names is the case's (an exact name stands for its id); the first
 * `LORE_PER_TURN` such entries are kept, and the rest are over the count.
 */
export function acceptLore(graph: ClueGraphCase, entries: readonly LoreEntry[]): { kept: LoreEntry[]; dropped: LoreDrop[] } {
  const kept: LoreEntry[] = [];
  const dropped: LoreDrop[] = [];
  for (const entry of entries) {
    const fact = entry.fact.trim();
    const { location, character } = entry.about;
    const place = location === undefined ? undefined : resolveId(graph.locations, location);
    const person = character === undefined ? undefined : resolveId(graph.characters, character);
    let reason: LoreDropReason | null = null;
    if (fact.length === 0) reason = "no_fact";
    else if (location === undefined && character === undefined) reason = "names_nothing";
    else if (place === null || person === null) reason = "unknown_id";
    else if (wordCount(fact) > LORE_FACT_WORDS) reason = "too_long";
    else if (kept.length >= LORE_PER_TURN) reason = "over_count";
    if (reason !== null) {
      dropped.push({ entry, reason });
      continue;
    }
    kept.push({ about: { ...(place ? { location: place } : {}), ...(person ? { character: person } : {}) }, fact });
  }
  return { kept, dropped };
}

interface HistoryRow {
  payload?: Record<string, unknown> | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readEntry(value: unknown): LoreEntry | null {
  if (!isRecord(value) || typeof value.fact !== "string" || !isRecord(value.about)) return null;
  const { location, character } = value.about;
  return {
    about: {
      ...(typeof location === "string" ? { location } : {}),
      ...(typeof character === "string" ? { character } : {}),
    },
    fact: value.fact,
  };
}

/** Every lore entry a history saved, oldest first. */
export function loreOf(history: readonly HistoryRow[]): LoreEntry[] {
  return history.flatMap((row) => {
    const saved = row.payload?.lore;
    return Array.isArray(saved) ? saved.flatMap((value) => readEntry(value) ?? []) : [];
  });
}

function readLie(value: unknown): SavedLie | null {
  if (!isRecord(value)) return null;
  const { character, says, why } = value;
  return typeof character === "string" && typeof says === "string" && typeof why === "string" ? { character, says, why } : null;
}

/**
 * The lies a character made up in a history, oldest first, as they are handed
 * back to that character's later lines: a lie saved twice counts once.
 */
export function liesOf(history: readonly HistoryRow[], character: string): TalkLie[] {
  const told: TalkLie[] = [];
  for (const row of history) {
    const saved = row.payload?.lies;
    if (!Array.isArray(saved)) continue;
    for (const lie of saved.flatMap((value) => readLie(value) ?? [])) {
      const same = (entry: TalkLie) => entry.says.trim().toLowerCase() === lie.says.trim().toLowerCase();
      if (lie.character === character && !told.some(same)) told.push({ says: lie.says, why: lie.why });
    }
  }
  return told;
}

const TITLES = new Set(["mr", "mrs", "ms", "miss", "dr", "the"]);

/**
 * How a line and the names it is matched against are both read: as words, in
 * lower case without accents, with a possessive's "'s" gone, punctuation and
 * hyphens as breaks, and titles and "the" left out. "Mr Thorne’s garden",
 * "Mr. Thorne's Garden" and thorne_garden all read "thorne garden".
 */
function words(text: string): string[] {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/['\u2019]s?\b/g, "")
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length > 0 && !TITLES.has(word));
}

/**
 * Whether a line names each place: by its id, its name, or the last word of
 * its name where no other place's ends the same ("the shed" is the Potting
 * Shed; "the hall" names neither of two halls), except after "this" or "that",
 * which point at where the player stands ("this room").
 */
function placesNamedBy(graph: ClueGraphCase, said: string[]): (id: string) => boolean {
  const last = (id: string) => words(graph.locations[id].name).at(-1);
  const ends = Object.keys(graph.locations).map(last);
  return (id) => {
    if (mentions(said, [words(id), words(graph.locations[id].name)])) return true;
    const head = last(id);
    if (head === undefined || head.length < 3 || ends.filter((end) => end === head).length !== 1) return false;
    return said.some((word, index) => word === head && !POINTING.has(said[index - 1]));
  };
}

const POINTING = new Set(["this", "that"]);

/** A person by their id, their name, or each word of the name of three letters or more: "Dobbs" names Mr. Dobbs. */
function personTerms(id: string, name: string): string[][] {
  return [words(id), words(name), ...words(name).filter((word) => word.length >= 3).map((word) => [word])];
}

/**
 * Whether the line's words hold a term's, in order. A term of two words or
 * more also matches with an "s" on a word ("thornes garden"); a single word
 * only as it is, so "the reeds" never names Mrs. Reed.
 */
function mentions(said: string[], terms: string[][]): boolean {
  return terms.some(
    (term) =>
      term.length > 0 &&
      said.some((_, start) =>
        term.every((word, offset) => said[start + offset] === word || (term.length > 1 && said[start + offset] === `${word}s`)),
      ),
  );
}

/** The places and people a player's line names, by id, name or a word of a person's name. */
export function namedInLine(graph: ClueGraphCase, line: string | null): { locations: Set<string>; characters: Set<string> } {
  const said = words(line ?? "");
  return {
    locations: new Set(Object.keys(graph.locations).filter(placesNamedBy(graph, said))),
    characters: new Set(Object.keys(graph.characters).filter((id) => mentions(said, personTerms(id, graph.characters[id].name)))),
  };
}

/** Who stands at a location, as an arrival shows them. */
export function presentAt(graph: ClueGraphCase, location: string): string[] {
  return Object.keys(graph.characters).filter((id) => graph.characters[id].location === location);
}

/** What a turn is about, for choosing its lore. */
export interface LoreFocus {
  /** Where the turn happens. */
  location: string;
  /** Who is being talked to, if anyone. */
  character?: string | null;
  /** Who else the turn shows: on an arrival, everyone standing there. */
  present?: readonly string[];
  /** The player's words this turn, if any. */
  line?: string | null;
}

function aboutNames(graph: ClueGraphCase, about: LoreEntry["about"]): string {
  return [
    about.character && graph.characters[about.character]?.name,
    about.location && graph.locations[about.location]?.name,
  ].filter(Boolean).join(", ");
}

/**
 * The session's lore a turn is handed: the entries about where it happens, who
 * is being talked to or shown, or a place or person the player's line names;
 * oldest first and newest last, the newest `LORE_IN_CONTEXT`. A detail retold
 * and saved again counts once, where it was last told.
 */
export function selectLore(graph: ClueGraphCase, history: readonly HistoryRow[], focus: LoreFocus): ToldLore[] {
  const named = namedInLine(graph, focus.line ?? null);
  const applies = ({ about }: LoreEntry) =>
    (about.location !== undefined && (about.location === focus.location || named.locations.has(about.location))) ||
    (about.character !== undefined &&
      (about.character === focus.character || focus.present?.includes(about.character) || named.characters.has(about.character)));
  const same = (entry: LoreEntry) =>
    JSON.stringify([entry.about.location ?? null, entry.about.character ?? null, entry.fact.trim().toLowerCase()]);
  const applying = loreOf(history).filter(applies);
  return applying
    .filter((entry, index) => !applying.slice(index + 1).some((later) => same(later) === same(entry)))
    .slice(-LORE_IN_CONTEXT)
    .map((entry) => ({ about: aboutNames(graph, entry.about), fact: entry.fact }));
}
