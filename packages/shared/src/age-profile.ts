/**
 * Age-appropriate text — the single source of truth for ages 6–11.
 *
 * The engine and the evaluation harness both import this file directly, so
 * narrator and judge always agree on what a given age can read.
 *
 * The model has TWO independent dials:
 *
 *   1. COMPLEXITY (depends on age only) — how hard the words and sentences are:
 *      soft sentence-length guidance, vocabulary guidance, and how many
 *      unfamiliar words a passage may introduce. This does NOT change with the
 *      kind of interaction.
 *
 *   2. LENGTH (depends on interaction × age) — how many words of its own the
 *      narrator writes. Each (interaction, age) pair has ONE explicit target
 *      word budget (see WORD_BUDGET). The budget is a direction, never a limit,
 *      and it never outranks content: what a turn must say (a clue, the place's
 *      facts, how someone looks) is said in full first, and the budget sizes
 *      only what the narrator adds around it. A character may talk at length or
 *      curtly, as their personality fits, and the moment may run longer. There
 *      is no minimum. Budgets are listed explicitly per age rather than derived
 *      from a multiplier, so the actual target at each age is legible at a
 *      glance.
 *
 * The per-age levels are informed by UK National Curriculum English (KS1/KS2),
 * © Crown copyright, reused under the Open Government Licence v3.0, and by the
 * usual reading-age framing (a Flesch–Kincaid grade of about `age − 5`). Those
 * are the basis for the targets below; the numbers are our own engineering
 * interpretation to calibrate against samples, not reproduced third-party data.
 */

/** Complexity profile for a single age. */
export interface AgeProfile {
  /** Reading age of the investigator (6–11). */
  age: number;
  /** Approximate UK school year for context, e.g. "Year 3". */
  ukYear: string;
  /** Soft guidance for the longest sentence, in words. Not a hard cap. */
  softSentenceWords: number;
  /**
   * How many unfamiliar / "stretch" words a passage may introduce at this age.
   * Younger ages tolerate fewer new words.
   */
  newWordAllowance: number;
  /** Plain-language vocabulary guidance, safe to drop into a prompt. */
  vocabGuidance: string;
}

export const MIN_READING_AGE = 6;
export const MAX_READING_AGE = 11;

const PROFILES: Record<number, AgeProfile> = {
  6: {
    age: 6,
    ukYear: "Year 1–2",
    softSentenceWords: 8,
    newWordAllowance: 0,
    vocabGuidance:
      "Use only the most common, everyday words. Almost every word should be one or two syllables.",
  },
  7: {
    age: 7,
    ukYear: "Year 2–3",
    softSentenceWords: 10,
    newWordAllowance: 1,
    vocabGuidance: "Use common, everyday words.",
  },
  8: {
    age: 8,
    ukYear: "Year 3",
    softSentenceWords: 12,
    newWordAllowance: 1,
    vocabGuidance: "Use familiar words.",
  },
  9: {
    age: 9,
    ukYear: "Year 4",
    softSentenceWords: 14,
    newWordAllowance: 2,
    vocabGuidance: "Everyday vocabulary, kept concrete.",
  },
  10: {
    age: 10,
    ukYear: "Year 5",
    softSentenceWords: 16,
    newWordAllowance: 3,
    vocabGuidance:
      "A broader vocabulary is fine, including unfamiliar words a reader can work out from context.",
  },
  11: {
    age: 11,
    ukYear: "Year 6",
    softSentenceWords: 18,
    newWordAllowance: 4,
    vocabGuidance:
      "Richer language and the occasional figurative turn of phrase are welcome, as long as the meaning stays clear and vivid.",
  },
};

/**
 * The kinds of player-facing interaction, one per runtime narrator role.
 */
export type InteractionId =
  | "intro" // game-start: opening narration
  | "ambience" // the move action and game-enter: arriving at a place and whoever is there
  | "search_empty" // the search action (bare): a dead-end search
  | "search_find" // the search action (targeted): a clue reveal
  | "talk_greeting" // the talk action: begin a conversation
  | "talk_round" // the ask action: an interrogation round
  | "talk_farewell" // the end-talk action: end a conversation
  | "accusation_open" // the accuse action: raise the stakes
  | "accusation_verdict"; // the accuse action: the final payoff

export interface Interaction {
  id: InteractionId;
  label: string;
  /** The runtime role / prompt this maps to. */
  role: string;
}

const INTERACTIONS: Record<InteractionId, Interaction> = {
  intro: { id: "intro", label: "Opening narration", role: "buildGameStartPrompt" },
  ambience: { id: "ambience", label: "Arrival at a location", role: "buildGameMovePrompt" },
  search_empty: { id: "search_empty", label: "Search — nothing found", role: "graph_search" },
  search_find: { id: "search_find", label: "Search — clue found", role: "graph_search" },
  talk_greeting: { id: "talk_greeting", label: "Conversation — greeting", role: "graph_talk" },
  talk_round: { id: "talk_round", label: "Conversation — interrogation round", role: "graph_talk" },
  talk_farewell: { id: "talk_farewell", label: "Conversation — farewell", role: "talk_end" },
  accusation_open: { id: "accusation_open", label: "Accusation — opening", role: "accusation_start" },
  accusation_verdict: { id: "accusation_verdict", label: "Accusation — verdict / payoff", role: "graph_accusation_round" },
};

/**
 * Explicit target word budget per (interaction, age). Read directly — no
 * multiplier. Budgets rise with age and with how much the moment needs to say;
 * the verdict (the payoff) and the arrival (the place, its searchable areas,
 * and whoever is there) are the most generous, the farewell the leanest.
 * All values are soft targets, biased short, with no minimum.
 */
const WORD_BUDGET: Record<InteractionId, Record<number, number>> = {
  //                     age:  6    7    8    9   10   11
  intro: { 6: 25, 7: 30, 8: 35, 9: 40, 10: 45, 11: 50 },
  ambience: { 6: 30, 7: 36, 8: 44, 9: 52, 10: 60, 11: 70 },
  search_empty: { 6: 10, 7: 12, 8: 15, 9: 18, 10: 20, 11: 25 },
  search_find: { 6: 15, 7: 20, 8: 25, 9: 30, 10: 35, 11: 40 },
  talk_greeting: { 6: 10, 7: 12, 8: 14, 9: 16, 10: 18, 11: 20 },
  talk_round: { 6: 20, 7: 25, 8: 30, 9: 35, 10: 40, 11: 45 },
  talk_farewell: { 6: 8, 7: 10, 8: 12, 9: 14, 10: 16, 11: 18 },
  accusation_open: { 6: 18, 7: 22, 8: 26, 9: 30, 10: 35, 11: 40 },
  accusation_verdict: { 6: 30, 7: 35, 8: 40, 9: 45, 10: 50, 11: 60 },
};

/** Clamp an arbitrary number into the supported 6–11 age range. */
export function clampReadingAge(age: number): number {
  if (!Number.isFinite(age)) return MIN_READING_AGE;
  const rounded = Math.round(age);
  if (rounded < MIN_READING_AGE) return MIN_READING_AGE;
  if (rounded > MAX_READING_AGE) return MAX_READING_AGE;
  return rounded;
}

/** Get the age profile for a reading age, clamped to the supported range. */
export function getAgeProfile(age: number): AgeProfile {
  return PROFILES[clampReadingAge(age)];
}

/** All profiles, youngest to oldest. */
export function allAgeProfiles(): AgeProfile[] {
  return Object.values(PROFILES).sort((a, b) => a.age - b.age);
}

/** Look up an interaction definition. */
export function getInteraction(id: InteractionId): Interaction {
  return INTERACTIONS[id];
}

/** All interactions. */
export function allInteractions(): Interaction[] {
  return Object.values(INTERACTIONS);
}

/** The explicit target word budget for an interaction at a given age. */
export function wordBudget(id: InteractionId, age: number): number {
  return WORD_BUDGET[id][clampReadingAge(age)];
}

/**
 * Age-only complexity guidance, prompt-ready. Same for every interaction.
 * Plain text, no third-party content.
 */
export function renderComplexityGuidance(age: number): string {
  const p = getAgeProfile(age);
  const newWords =
    p.newWordAllowance === 0
      ? `Do not introduce any words a ${p.age}-year-old would not already know.`
      : `Introduce at most ${p.newWordAllowance} word${p.newWordAllowance > 1 ? "s" : ""} a ${p.age}-year-old would not already know, and only when the meaning is clear from the surrounding text.`;
  return [
    `The reader is ${p.age} years old (about UK ${p.ukYear}). Match this reading level:`,
    `- Sentences: keep them short and clear. Most sentences should stay under about ${p.softSentenceWords} words.`,
    `- Words: ${p.vocabGuidance}`,
    `- New words: ${newWords}`,
    `- The writing should be comfortable for a ${p.age}-year-old to read unaided.`,
  ].join("\n");
}

// How every length guidance ends: the budget is a direction, and the moment or
// a character's own way of talking may take it either way.
const LENGTH_DIRECTION =
  "This is a direction, not a limit: the moment, or a character's personality, may take it longer or shorter. Never write a wall of text.";

/**
 * The first line of length guidance: what the turn must say comes first and in
 * full, so no budget can cause the narrator to drop it. `mustSay` names it for
 * the role; without one, the role's task is what it must say.
 */
function contentFirst(mustSay?: string): string {
  return mustSay
    ? `Length: first say everything this turn must say, in full: ${mustSay}. Length never outranks it.`
    : "Length: first say everything the task asks, in full. Length never outranks it.";
}

/**
 * Length guidance for a specific interaction at an age: content first, then
 * one explicit word budget for the narrator's own words, as a direction.
 */
export function renderLengthGuidance(id: InteractionId, age: number, mustSay?: string): string {
  const target = wordBudget(id, age);
  return [
    contentFirst(mustSay),
    `Then be as brief as that allows: aim for about ${target} words of your own around it. ${LENGTH_DIRECTION}`,
  ].join("\n");
}

/**
 * Length guidance for an interaction whose budget depends on an outcome only
 * the narrator knows. Bare search can pick a budget up front because the
 * backend already knows whether a clue is coming; a targeted search cannot,
 * because the model itself judges whether the player's description hits
 * anything. Rather than always billing the roomier budget, state both and let
 * the outcome select one.
 */
export function renderOutcomeLengthGuidance(
  age: number,
  branches: readonly { id: InteractionId; when: string }[],
  mustSay?: string,
): string {
  const clauses = branches.map(
    (b) => `${b.when}, aim for about ${wordBudget(b.id, age)} words`,
  );
  return [
    contentFirst(mustSay),
    `Then be as brief as that allows, in words of your own around it: ${clauses.join("; ")}. ${LENGTH_DIRECTION}`,
  ].join("\n");
}

/** Combined complexity + length guidance for an interaction at an age. */
export function renderGuidance(id: InteractionId, age: number, mustSay?: string): string {
  return `${renderComplexityGuidance(age)}\n${renderLengthGuidance(id, age, mustSay)}`;
}

/**
 * Two lines the narrator writes outside an interaction, each with an explicit
 * word budget per age: a case's menu line (the `one_liner` role, from the
 * case's first opening fact) and a notebook line (a clue as the investigator
 * noted it).
 */
export type LineId = "menu_line" | "notebook_line";

const LINE_BUDGET: Record<LineId, Record<number, number>> = {
  menu_line: { 6: 8, 7: 10, 8: 12, 9: 14, 10: 16, 11: 18 },
  notebook_line: { 6: 12, 7: 14, 8: 16, 9: 20, 10: 24, 11: 28 },
};

/** The explicit target word budget for a line at a given age. */
export function lineBudget(id: LineId, age: number): number {
  return LINE_BUDGET[id][clampReadingAge(age)];
}

/** Every line with its own budget. */
export function allLines(): LineId[] {
  return Object.keys(LINE_BUDGET) as LineId[];
}
