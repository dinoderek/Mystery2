import { has } from "./clue-graph-reach.ts";
import { ACCOUNT_TIME, type ClueGraphAccountEntry, type ClueGraphCase } from "./clue-graph-schema.ts";

/**
 * The checks on a character's `account` (`docs/clue-graph.md`, "The case
 * file"): each entry references one of the character's own statements or
 * tells, never a false statement, never twice; every true statement of theirs
 * is in it; and it runs in time order. A character with no account is not
 * checked.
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

function checkAccount(graph: ClueGraphCase, character: string, account: ClueGraphAccountEntry[], report: Report) {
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
  times?.forEach((time, index) => {
    if (index > 0 && time < times[index - 1])
      report(
        [...at, index, "at"],
        `Entry at "${account[index].at}" runs out of time order: it comes before "${account[index - 1].at}" above it`,
      );
  });
}

export function checkAccounts(graph: ClueGraphCase, report: Report) {
  for (const [id, character] of Object.entries(graph.characters))
    if (character.account) checkAccount(graph, id, character.account, report);
}
