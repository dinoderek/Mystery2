// How many accusations a game has, and which conversation is open, derived from
// its events alone, so a live game, a resumed one and a replay count the same
// (`docs/game.md`, "The accusation").
//
// An accusation is a dialogue the judge leads. Each line of it saves one
// event: `accuse_failed` for a line that leaves the case unproven, and
// `accuse_resolved` for the line that ends the case, won or lost. The
// conversation spends one accusation when it closes unproven: a ruling of not
// proven (`accuse_failed` with `spent`), or `back` after the judge has started
// probing (`accuse_back` with `spent`).

/** The accusations a game starts with. */
export const ACCUSATIONS = 3;

/**
 * The judge's turns on one accusation: on the last, the judge must rule, so
 * even an investigator with nothing to say reaches an end.
 */
export const JUDGE_TURNS = 6;

/** A line of the accusation that did not end the case. */
export const ACCUSE_FAILED = "accuse_failed";
/** A judged accusation that ended the case, won or lost. */
export const ACCUSE_RESOLVED = "accuse_resolved";
/** `back` out of the accusation. */
export const ACCUSE_BACK = "accuse_back";
/** A question about the case, asked after a win and answered from the truth. */
export const CASE_QUESTION = "case_question";

/** The judge's moves that probe the argument: once one is made, `back` spends the accusation. */
const PROBING_MOVES = new Set(["probe", "doubt"]);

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
 * The open accusation's lines, oldest first: the lines since it opened,
 * by the `accuse` scene or a first line typed in one go.
 * Empty when none has been played. `events` are the played ones.
 */
export function openRounds<E extends AccusationEvent>(events: E[]): E[] {
  let start = events.length;
  while (start > 0 && events[start - 1].event_type === ACCUSE_FAILED && events[start - 1].payload?.spent !== true) start -= 1;
  return events.slice(start);
}

/** The open accusation as the judge reads it: its opening scene, when it had one, and its lines. */
export function openAccusation<E extends AccusationEvent>(events: E[]): E[] {
  const rounds = openRounds(events);
  const before = events[events.length - rounds.length - 1];
  const opened = before?.event_type === "accuse_start";
  return opened ? [before, ...rounds] : rounds;
}

/** The judge's move on a saved line, as its event records it. */
export function moveOf(event: AccusationEvent): string | null {
  const saved = event.payload?.clue_graph_accusation as { move?: unknown } | undefined;
  return typeof saved?.move === "string" ? saved.move : null;
}

/** Whether a move probes the argument, after which `back` spends the accusation. */
export function isProbing(move: string | null): boolean {
  return move !== null && PROBING_MOVES.has(move);
}

/** Whether the judge has started probing the open accusation. */
export function hasProbed(events: AccusationEvent[]): boolean {
  return openRounds(events).some((event) => isProbing(moveOf(event)));
}

/** The judge's turns left on the open accusation, the coming one included. */
export function judgeTurnsLeft(events: AccusationEvent[]): number {
  return Math.max(JUDGE_TURNS - openRounds(events).length, 1);
}

function countOf(left: number): string {
  return left === 1 ? "1 accusation left" : `${left} accusations left`;
}

/**
 * What the accusation tells the player about the rule after each line. A fixed
 * line the engine adds after the narrator's, so it is always right and the
 * narrator never has to state it: the accusations left and what `back` costs.
 * `opening` is the scene's; `backSpends` once the judge has started probing.
 */
export function accusationRuleLine(left: number, { opening = false, backSpends = false } = {}): string {
  const count = `You have ${countOf(left)}.`;
  if (opening) return `${count} Tell the judge who did it and why. Type "back" to go back: that is free.`;
  if (!backSpends) return `${count} Type "back" to go back: that is free.`;
  if (left <= 1) return `This is your last accusation. Typing "back" now ends the case.`;
  return `${count} Type "back" to investigate more: that uses up this accusation.`;
}

/** What the player reads when the judge rules an accusation not proven. */
export function accusationSpentLine(left: number): string {
  return `That accusation is used up. You have ${countOf(left)}. Back to investigating.`;
}
