// How many accusations a game has, and which conversation is open, derived from
// its events alone, so a live game, a resumed one and a replay count the same
// (`docs/game.md`, "The accusation").
//
// An accusation is a conversation with the judge. Each line of it saves one
// event: `accuse_failed` for a round that leaves the case unproven, and
// `accuse_resolved` for the round that ends the case, won or lost. The
// conversation spends one accusation when it closes unproven: `back` after a
// judged round (`accuse_back` with `spent`), or the round that reaches the
// limit (`accuse_failed` with `spent`).

/** The accusations a game starts with. */
export const ACCUSATIONS = 3;

/**
 * The rounds one accusation hears before the judge sets it aside, questions
 * back included, so even an investigator with nothing to cite reaches an end.
 */
export const ROUNDS_PER_ACCUSATION = 4;

/** A round of the accusation that did not end the case. */
export const ACCUSE_FAILED = "accuse_failed";
/** A judged accusation that ended the case, won or lost. */
export const ACCUSE_RESOLVED = "accuse_resolved";
/** `back` out of the accusation. */
export const ACCUSE_BACK = "accuse_back";
/** The reply kind of a round that asks the investigator what they mean, judging nothing. */
export const CLARIFY = "clarify";
/** A question about the case, asked after a win and answered from the truth. */
export const CASE_QUESTION = "case_question";

interface AccusationEvent {
  event_type: string;
  payload?: Record<string, unknown> | null;
}

/** Whether an event closed an accusation unproven. */
function spendsOne(event: AccusationEvent): boolean {
  if (event.event_type === ACCUSE_FAILED || event.event_type === ACCUSE_BACK) return event.payload?.spent === true;
  return event.event_type === ACCUSE_RESOLVED && event.payload?.judge_result === "lose";
}

/** The accusations spent so far. */
export function accusationsSpent(events: AccusationEvent[]): number {
  return events.filter(spendsOne).length;
}

/** The accusations left, never below zero. */
export function accusationsLeft(events: AccusationEvent[]): number {
  return Math.max(ACCUSATIONS - accusationsSpent(events), 0);
}

/** Whether the open accusation is the last one. */
export function isLastAccusation(events: AccusationEvent[]): boolean {
  return accusationsLeft(events) <= 1;
}

/**
 * The open accusation's rounds, oldest first: the rounds since it opened,
 * by the `accuse` scene, the forced one, or a first round typed in one line.
 * Empty when none has been played. `events` are the played ones.
 */
export function openRounds<E extends AccusationEvent>(events: E[]): E[] {
  let start = events.length;
  while (start > 0 && events[start - 1].event_type === ACCUSE_FAILED && events[start - 1].payload?.spent !== true) start -= 1;
  return events.slice(start);
}

/** The open accusation as the judge reads it: its opening scene, when it had one, and its rounds. */
export function openAccusation<E extends AccusationEvent>(events: E[]): E[] {
  const rounds = openRounds(events);
  const before = events[events.length - rounds.length - 1];
  const opened = before && (before.event_type === "accuse_start" || before.event_type === "forced_endgame");
  return opened ? [before, ...rounds] : rounds;
}

/** Whether a round judged the case, rather than asking what the investigator meant. */
export function isJudgedRound(event: AccusationEvent): boolean {
  return event.event_type === ACCUSE_FAILED && event.payload?.reply_kind !== CLARIFY;
}

/** The judged rounds the open accusation has heard. */
export function judgedRounds(events: AccusationEvent[]): number {
  return openRounds(events).filter(isJudgedRound).length;
}

/** The rounds the open accusation has heard, questions back included. */
export function roundsHeard(events: AccusationEvent[]): number {
  return openRounds(events).length;
}

/** Out of turns, the accusation is forced: there is no way back to exploring. */
export function accusationForced(session: { mode: string; time_remaining: number }): boolean {
  return session.mode === "accuse" && session.time_remaining === 0;
}

function countOf(left: number): string {
  return left === 1 ? "1 accusation left" : `${left} accusations left`;
}

/** Where the open accusation stands after a round, this one included. */
export interface RoundsSoFar {
  heard: number;
  judged: number;
}

/**
 * What the accusation tells the player about the rule after each line. A fixed
 * line the engine adds after the narrator's, so it is always right and the
 * narrator never has to state it. Without `rounds` it is the opening scene's.
 */
export function accusationRuleLine(left: number, forced: boolean, rounds?: RoundsSoFar): string {
  const count = `You have ${countOf(left)}.`;
  const noBack = "Time is up, so there is no going back.";
  if (!rounds) return `${count} Tell the judge who did it and why. ${forced ? noBack : 'Type "back" to go back: that is free.'}`;
  const more = ROUNDS_PER_ACCUSATION - rounds.heard;
  const hears = `The judge hears ${more === 1 ? "1 more answer" : `${more} more answers`} on this accusation.`;
  if (forced) return `${count} ${hears} ${noBack}`;
  if (rounds.judged === 0) return `${count} ${hears} Type "back" to go back: that is free.`;
  if (left <= 1) return `This is your last accusation. ${hears} Typing "back" now ends the case.`;
  return `${count} ${hears} Type "back" to investigate more: that uses up this accusation.`;
}

/** What the player reads when the judge sets an accusation aside unproven. */
export function accusationSpentLine(left: number, forced: boolean): string {
  const tail = forced ? "Time is up: make your next accusation." : "Back to investigating.";
  return `That accusation is used up. You have ${countOf(left)}. ${tail}`;
}
