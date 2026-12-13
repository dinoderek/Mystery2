import { conditionMet, has } from "./clue-graph-reach.ts";
import { ACCOUNT_TIME, type ClueGraphAccountEntry, type ClueGraphCase } from "./clue-graph-schema.ts";

/**
 * The checks on a character's `account` (`docs/clue-graph.md`, "The case
 * file"): each entry references one of the character's own statements or
 * tells, never a false statement, never twice; every true statement of theirs
 * is in it; it runs in time order; and, when the case names its window, an
 * entry falls in it or lasts into it. Each overlapping entry names a clue.
 * A wholly secret window needs a lie available without a gate.
 */

type Report = (path: (string | number)[], message: string) => void;

const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const MINUTES_A_DAY = 24 * 60;

/**
 * Minutes from Monday's start, or from the start of the day when the account
 * names no weekday, for each entry. An entry with no weekday keeps the day of
 * the entry before it, so an account runs within one week, Monday to Sunday.
 * Null, reported at `account.0.at`, when a later entry names a day the first
 * does not.
 */
function minutes(account: ClueGraphAccountEntry[], report: (index: number, message: string) => void): number[] | null {
  const parts = account.map((entry) => ACCOUNT_TIME.exec(entry.at)!);
  if (parts[0][1] === undefined && parts.some((part) => part[1] !== undefined)) {
    report(0, "An account that names a day names one on its first entry");
    return null;
  }
  let day = 0;
  return parts.map(([, weekday, hours, mins]) => {
    if (weekday !== undefined) day = WEEKDAYS.indexOf(weekday);
    return day * MINUTES_A_DAY + Number(hours) * 60 + Number(mins);
  });
}

const namesDay = (time: string) => ACCOUNT_TIME.exec(time)![1] !== undefined;

/** Minutes as `minutes` counts them, on `day` unless the time names its own. */
function minutesOn(time: string, day: number): number {
  const [, weekday, hours, mins] = ACCOUNT_TIME.exec(time)!;
  const on = weekday === undefined ? day : WEEKDAYS.indexOf(weekday);
  return on * MINUTES_A_DAY + Number(hours) * 60 + Number(mins);
}

/**
 * When a lasting time ends: on the start's day, or the next when it is
 * earlier, unless it names a day of its own.
 */
function endOf(start: number, end: string): number {
  const minutesThatDay = minutesOn(end, Math.floor(start / MINUTES_A_DAY));
  return !namesDay(end) && minutesThatDay < start ? minutesThatDay + MINUTES_A_DAY : minutesThatDay;
}

/** The case's window, in minutes as `minutes` counts them. */
interface Window {
  from: number;
  to: number;
  label: string;
  namesDay: boolean;
}

/** The window, or null when the case names none or, reported, it ends before it starts. */
function windowOf(graph: ClueGraphCase, report: Report): Window | null {
  const window = graph.truth.window;
  if (window === undefined) return null;
  const from = minutesOn(window.from, 0);
  const to = endOf(from, window.to);
  if (to < from) {
    report(["truth", "window", "to"], `The window ends at "${window.to}", before it starts at "${window.from}"`);
    return null;
  }

  return { from, to, label: `${window.from} to ${window.to}`, namesDay: namesDay(window.from) };
}

/** A gated statement, or a tell that can only come out with a gated statement. */
function isSecret(graph: ClueGraphCase, id: string): boolean {
  if (!has(graph.clues, id)) return false;
  const clue = graph.clues[id];
  if (clue.reached?.by === "gated") return true;
  if (clue.kind !== "tell" || clue.reached.by !== "seen" || clue.reached.with === undefined) return false;
  return !conditionMet(graph, clue.reached.with, (other) => graph.clues[other]?.reached?.by !== "gated");
}

function checkWindowEntries(
  graph: ClueGraphCase,
  character: string,
  window: Window,
  entries: { entry: ClueGraphAccountEntry; index: number }[],
  report: Report,
) {
  const at = ["characters", character, "account"];
  if (entries.length === 0) {
    report(
      at,
      `The account has no entry in the window, ${window.label}: say where they were and what they did then, with "until" for an entry that lasts into it`,
    );
    return;
  }
  for (const { entry, index } of entries)
    if (entry.text !== undefined)
      report([...at, index], `An entry overlapping the window, ${window.label}, must reference one of the character's clues`);

  if (!entries.every(({ entry }) => entry.clue !== undefined && isSecret(graph, entry.clue))) return;
  const hasLie = Object.values(graph.clues).some(
    (clue) =>
      clue.kind === "statement" &&
      !clue.truth &&
      clue.source.character === character &&
      (clue.reached.by === "asked" || clue.reached.by === "first_meeting"),
  );
  if (!hasLie)
    report(
      at,
      `Everything in the window, ${window.label}, is secret: give them a false statement covering the window, reached "asked" or "first_meeting"`,
    );
}

function checkAccount(
  graph: ClueGraphCase,
  character: string,
  account: ClueGraphAccountEntry[],
  window: Window | null,
  report: Report,
) {
  const at = ["characters", character, "account"];
  const placed = new Map<string, number>();
  account.forEach((entry, index) => {
    if (entry.clue === undefined) return;
    const path = [...at, index, "clue"];
    const clue = has(graph.clues, entry.clue) ? graph.clues[entry.clue] : undefined;
    if (!clue || clue.kind === "evidence" || clue.source.character !== character)
      report(path, `Reference "${entry.clue}" must name a statement or tell of "${character}"`);
    else if (clue.kind === "statement" && !clue.truth)
      report(path, `False statement "${entry.clue}" stays out of the account: its why holds the reason`);
    else if (placed.has(entry.clue))
      report(path, `Clue "${entry.clue}" is already in the account, at entry ${placed.get(entry.clue)}`);
    else placed.set(entry.clue, index);
  });
  for (const [id, clue] of Object.entries(graph.clues))
    if (clue.kind === "statement" && clue.truth && clue.source.character === character && !placed.has(id))
      report(at, `The account leaves out true statement "${id}"`);
  const times = minutes(account, (index, message) => report([...at, index, "at"], message));
  if (!times) return;
  times.forEach((time, index) => {
    if (index > 0 && time < times[index - 1])
      report(
        [...at, index, "at"],
        `Entry at "${account[index].at}" runs out of time order: it comes before "${account[index - 1].at}" above it`,
      );
  });
  const ends = account.map((entry, index) => (entry.until === undefined ? times[index] : endOf(times[index], entry.until)));
  ends.forEach((end, index) => {
    if (end < times[index])
      report([...at, index, "until"], `Entry at "${account[index].at}" ends at "${account[index].until}", before it starts`);
  });
  if (!window) return;
  if (window.namesDay !== namesDay(account[0].at)) {
    report(
      [...at, 0, "at"],
      window.namesDay
        ? "The window names a day, so the account names one on its first entry"
        : "The account names a day, so the window names one too",
    );
    return;
  }
  const inWindow = account
    .map((entry, index) => ({ entry, index }))
    .filter(({ index }) => times[index] <= window.to && ends[index] >= window.from);
  checkWindowEntries(graph, character, window, inWindow, report);
}

export function checkAccounts(graph: ClueGraphCase, report: Report) {
  const window = windowOf(graph, report);
  for (const [id, character] of Object.entries(graph.characters))
    checkAccount(graph, id, character.account, window, report);
}
