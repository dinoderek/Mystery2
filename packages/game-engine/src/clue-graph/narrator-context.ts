// What the narrator is given for a clue-graph talk line or search: the derived
// state, and nothing the player has not earned. Pure: the turn and the prompt
// builder compute it from the same history, so they cannot disagree.

import { spotMatchScore } from "../search-target.ts";
import { conditionMet } from "../../../shared/src/clue-graph-reach.ts";
import type { ClueGraphCase } from "../../../shared/src/clue-graph-schema.ts";
import { askable, gateOf, holds, lineOf, requiredGateUses, visibleSpots, type ClueGraphPlay } from "./play.ts";
import { namedSpotOf, talkState, type ClueGraphTalkState, type NamedSpot } from "./talk-state.ts";
import type { TalkLie, ToldLore } from "./lore.ts";

/**
 * One step of a character's own day, as the narrator is given it: plain text,
 * or one of their clues by id, read as its notebook line once held and as its
 * fact before. It is marked secret while it is gated and not out, or is a tell
 * seen with a statement that is. A secret entry carries the cover story for
 * its time: the statements its clue takes back that still stand and are said
 * already or told when asked.
 */
export interface AccountLine {
  at: string;
  until?: string;
  clue?: string;
  text: string;
  secret?: true;
  says_instead?: string[];
}

export interface GraphTalkContext {
  character: {
    id: string;
    name: string;
    sex: "male" | "female";
    nonverbal?: true;
    personality: string;
    /** On the first meeting only: how they look. Later turns keep to what was said. */
    appearance?: string[];
    /** What they want today, and what they fear. */
    wants: { want: string; fear: string };
    /** Their day around the mystery, in time order. */
    account: AccountLine[];
    views: Record<string, string>;
    about: string[];
  };
  /** What everyone in the story knows: who people are and how the day runs. */
  opening: string[];
  common_knowledge: string[];
  location_id: string;
  location_name: string;
  /** True when the investigator has just turned to them and said nothing yet. */
  greeting: boolean;
  state: ClueGraphTalkState;
  /** Details already told in this game about this place, this person or what the line names; absent when there are none. */
  lore?: ToldLore[];
  /** Lies this character made up earlier in this game: what they said, which is not true, and why; absent when there are none. */
  lies_told?: TalkLie[];
}

/**
 * A character's account for the narrator. A clue entry is secret while it is
 * not held and is gated, or is a tell seen with a statement that is secret.
 */
function accountOf(graph: ClueGraphCase, play: ClueGraphPlay, characterId: string): AccountLine[] {
  const held = holds(play);
  const hidden = (id: string): boolean => {
    if (held(id)) return false;
    const clue = graph.clues[id];
    if (gateOf(clue) !== null) return true;
    // A tell seen with statements is secret while they cannot all be out.
    return (
      clue.kind === "tell" &&
      clue.reached.by === "seen" &&
      clue.reached.with !== undefined &&
      !conditionMet(graph, clue.reached.with, (other) => !hidden(other))
    );
  };
  // A cover story is a lie they have told or would tell when asked: never one
  // still gated, and never first words not yet said.
  const tellable = new Set([...play.held, ...askable(graph, play, characterId)]);
  const account = graph.characters[characterId].account.filter(({ clue }) =>
    clue === undefined || requiredGateUses(graph, play, clue).every((use) => conditionMet(graph, use, held)),
  );
  return account.map((entry) => {
    const when = { at: entry.at, ...(entry.until === undefined ? {} : { until: entry.until }) };
    if (entry.clue === undefined) return { ...when, text: entry.text! };
    const secret = hidden(entry.clue);
    const clue = graph.clues[entry.clue];
    const cover = secret && clue.kind === "statement"
      ? (clue.takes_back ?? []).filter((id) => !play.retracted.includes(id) && tellable.has(id)).map((id) => lineOf(graph, play, id))
      : [];
    return {
      ...when,
      clue: entry.clue,
      text: lineOf(graph, play, entry.clue),
      ...(secret ? { secret: true as const } : {}),
      ...(cover.length > 0 ? { says_instead: cover } : {}),
    };
  });
}

/**
 * The talk context for one line, or for the greeting when `greeting` is set. A
 * greeting carries only what a greeting can hold: first words and the story so
 * far. Nothing is asked or shown yet, so nothing can open, and it is given no
 * secrets and no held clues. Their
 * wants, account and the common knowledge come on every talk; how they look,
 * only when they are first met. `told.lore` is what the session already told
 * that applies (`selectLore`); `told.lies` are the lies this character made up
 * (`liesOf`). A greeting asks nothing, so it may tell no new lie.
 */
export function buildGraphTalkContext(
  graph: ClueGraphCase,
  play: ClueGraphPlay,
  characterId: string,
  greeting: boolean,
  told: { lore?: ToldLore[]; lies?: TalkLie[] } = {},
): GraphTalkContext {
  const { lore = [], lies = [] } = told;
  const person = graph.characters[characterId];
  const state = talkState(graph, play, characterId);
  const firstMeeting = greeting && !play.met.includes(characterId);
  return {
    character: {
      id: characterId,
      name: person.name,
      sex: person.sex,
      ...(person.nonverbal ? { nonverbal: true } : {}),
      personality: person.personality,
      ...(firstMeeting ? { appearance: person.appearance } : {}),
      wants: person.wants,
      account: accountOf(graph, play, characterId),
      views: person.views ?? {},
      about: person.about ?? [],
    },
    opening: graph.opening.facts,
    common_knowledge: graph.common_knowledge,
    location_id: person.location,
    location_name: graph.locations[person.location].name,
    greeting,
    state: greeting ? { ...state, answers_if_asked: [], secrets: [], shows_when: [], held: [], may_lie: false } : state,
    ...(lore.length > 0 ? { lore } : {}),
    ...(lies.length > 0 ? { lies_told: lies } : {}),
  };
}

/** A clue a search can find, and where: a spot, or null for the room itself. */
export interface SearchCandidate {
  spot: string | null;
  clue: { id: string; text: string; names_spot?: NamedSpot };
}

/**
 * What a search can find. `known`: the engine resolved the spot (or the room,
 * for a plain search) and what it gives. `judge`: the words name no spot, so
 * the narrator decides which of the visible candidates, if any, they mean.
 */
export type SearchOutcome =
  | { kind: "known"; spot: string | null; finds: SearchCandidate["clue"] | null }
  | { kind: "judge"; candidates: SearchCandidate[] };

/**
 * The spot of this location a query names best, or null. A hidden spot not yet
 * visible wins only when it fits strictly better than every visible one: "the
 * shelf" between a visible top shelf and a hidden bottom one is about the one
 * in view.
 */
export function namedSpot(graph: ClueGraphCase, play: ClueGraphPlay, query: string): string | null {
  const place = graph.locations[play.at];
  const visible = new Set(visibleSpots(graph, play, play.at));
  let best: { name: string; score: number; visible: boolean } | null = null;
  for (const spot of place.spots) {
    const score = spotMatchScore(query, spot.name, place.name);
    if (score === null) continue;
    const shown = visible.has(spot.name);
    const better = best === null || score > best.score || (score === best.score && shown && !best.visible);
    if (better) best = { name: spot.name, score, visible: shown };
  }
  return best?.name ?? null;
}

function unheldAt(graph: ClueGraphCase, play: ClueGraphPlay, location: string, spot: string | null) {
  const held = holds(play);
  const id = Object.keys(graph.clues).find((clueId) => {
    const clue = graph.clues[clueId];
    // Evidence given in the opening is in no search.
    return (
      clue.kind === "evidence" &&
      clue.reached?.by !== "opening" &&
      clue.source.location === location &&
      (clue.source.spot ?? null) === spot
    );
  });
  if (id === undefined || held(id)) return null;
  const named = namedSpotOf(graph, id, held);
  return { id, text: graph.clues[id].fact, ...(named ? { names_spot: named } : {}) };
}

/** What a search can find, as the narrator is told it. */
export function searchOutcome(
  graph: ClueGraphCase,
  play: ClueGraphPlay,
  query: string | null,
): SearchOutcome {
  return resolveGraphSearchWords(graph, play, query).outcome;
}

/**
 * The search the words make: what the narrator is told, and the spot the event
 * records when the outcome is known (null for the room itself). A hidden spot
 * named before its pointer is held is recorded, and finds nothing; the
 * narrator is told only that the search finds nothing, never the spot's name.
 */
export function resolveGraphSearchWords(
  graph: ClueGraphCase,
  play: ClueGraphPlay,
  query: string | null,
): { outcome: SearchOutcome; spot: string | null } {
  const location = play.at;
  const visible = visibleSpots(graph, play, location);
  const named = query === null ? null : namedSpot(graph, play, query);
  if (named !== null && !visible.includes(named))
    return { outcome: { kind: "known", spot: null, finds: null }, spot: named };
  if (query === null || named !== null)
    return { outcome: { kind: "known", spot: named, finds: unheldAt(graph, play, location, named) }, spot: named };
  const candidates = [null, ...visible].flatMap((spot) => {
    const clue = unheldAt(graph, play, location, spot);
    return clue ? [{ spot, clue }] : [];
  });
  return { outcome: { kind: "judge", candidates }, spot: null };
}

/**
 * The line the game adds after a search that landed on no visible spot (the
 * room itself, words naming no spot, a hidden spot, or gibberish): every spot
 * the player can search here, by the name `search <spot>` takes, in the case's
 * order. Null after a search of a visible spot, or where no spot is visible.
 * `play` is the play after the search.
 */
export function spotsToSearchLine(
  graph: ClueGraphCase,
  play: ClueGraphPlay,
  landed: string | undefined,
): string | null {
  const spots = visibleSpots(graph, play, play.at);
  if (spots.length === 0 || (landed !== undefined && spots.includes(landed))) return null;
  const listed = spots.length === 1 ? spots[0] : `${spots.slice(0, -1).join(", ")} or ${spots.at(-1)}`;
  return `You could search ${listed}.`;
}

export interface GraphSearchContext {
  location_id: string;
  location_name: string;
  /** The facts about the place, to word. */
  location_facts: string[];
  search_query: string | null;
  /** The only spots the narrator may mention. */
  visible_spots: string[];
  outcome: SearchOutcome;
  /** Details already told in this game about this place or what the words name; absent when there are none. */
  lore?: ToldLore[];
}

export function buildGraphSearchContext(
  graph: ClueGraphCase,
  play: ClueGraphPlay,
  query: string | null,
  lore: ToldLore[] = [],
): GraphSearchContext {
  const place = graph.locations[play.at];
  return {
    location_id: play.at,
    location_name: place.name,
    location_facts: place.facts,
    search_query: query,
    visible_spots: visibleSpots(graph, play, play.at),
    outcome: searchOutcome(graph, play, query),
    ...(lore.length > 0 ? { lore } : {}),
  };
}
