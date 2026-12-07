import {
  type ClueGraphCase,
  type ClueGraphClue,
  type ClueGraphCondition,
  type ClueGraphGate,
} from "./clue-graph-schema.ts";

/** Whether a map of the case has its own entry at `key`, never an inherited name. */
export function has(map: object, key: string): boolean {
  return Object.hasOwn(map, key);
}

/** What a reach test asks of the clues held so far. */
export type Holds = (id: string) => boolean;

/** A condition's parts, beyond a lone id, and how many must hold: a list or `any`, one; `all`, every one. */
export function conditionParts(
  condition: Exclude<ClueGraphCondition, string>,
): { match: "any" | "all"; parts: ClueGraphCondition[] } {
  if (Array.isArray(condition)) return { match: "any", parts: condition };
  return "all" in condition ? { match: "all", parts: condition.all } : { match: "any", parts: condition.any };
}

/** Whether a condition holds over the clues `holds` admits, through the conclusions it names. */
export function conditionMet(
  graph: ClueGraphCase,
  condition: ClueGraphCondition,
  holds: Holds,
  followed: ReadonlySet<string> = new Set(),
): boolean {
  if (typeof condition === "string") {
    if (!has(graph.conclusions, condition)) return holds(condition);
    // A ring of conclusions, which the validator reports, never holds.
    if (followed.has(condition)) return false;
    return conditionMet(graph, graph.conclusions[condition].rule, holds, new Set(followed).add(condition));
  }
  const split = conditionParts(condition);
  const met = (part: ClueGraphCondition) => conditionMet(graph, part, holds, followed);
  return split.match === "all" ? split.parts.every(met) : split.parts.some(met);
}

/**
 * Every clue a condition can rest on, through the conclusions it names. Each
 * conclusion is followed once, so a ring of conclusions, which the validator
 * reports, ends.
 */
export function conditionLeaves(
  graph: ClueGraphCase,
  condition: ClueGraphCondition,
  out = new Set<string>(),
  followed = new Set<string>(),
): Set<string> {
  if (typeof condition !== "string")
    conditionParts(condition).parts.forEach((part) => conditionLeaves(graph, part, out, followed));
  else if (!has(graph.conclusions, condition)) out.add(condition);
  else if (!followed.has(condition)) {
    followed.add(condition);
    conditionLeaves(graph, graph.conclusions[condition].rule, out, followed);
  }
  return out;
}

/** The clues every way of meeting a condition holds, through the conclusions it names. */
export function conditionNeeds(
  graph: ClueGraphCase,
  condition: ClueGraphCondition,
  followed: ReadonlySet<string> = new Set(),
): Set<string> {
  if (typeof condition === "string") {
    if (!has(graph.conclusions, condition)) return new Set([condition]);
    if (followed.has(condition)) return new Set();
    return conditionNeeds(graph, graph.conclusions[condition].rule, new Set(followed).add(condition));
  }
  const split = conditionParts(condition);
  const each = split.parts.map((part) => conditionNeeds(graph, part, followed));
  if (split.match === "all") return new Set(each.flatMap((set) => [...set]));
  return each.reduce((left, right) => new Set([...left].filter((id) => right.has(id))));
}

/**
 * A condition in words, ids as written: a list or `any` joins with "or", `all`
 * with "and", a nested group in brackets. With `holds`, an any-of names only
 * the parts that hold.
 */
export function conditionWords(graph: ClueGraphCase, condition: ClueGraphCondition, holds?: Holds): string {
  if (typeof condition === "string") return condition;
  const split = conditionParts(condition);
  const parts =
    holds && split.match === "any" ? split.parts.filter((part) => conditionMet(graph, part, holds)) : split.parts;
  const words = parts.map((part) => {
    const inner = conditionWords(graph, part, holds);
    return typeof part !== "string" && conditionParts(part).parts.length > 1 ? `(${inner})` : inner;
  });
  return words.join(split.match === "all" ? " and " : " or ");
}

/** The spot an evidence clue sits in, or undefined for a location's plain search. */
function hiddenBy(
  graph: ClueGraphCase,
  location: string,
  spot: string | undefined,
): ClueGraphCondition | undefined {
  if (spot === undefined) return undefined;
  if (!has(graph.locations, location)) return undefined;
  return graph.locations[location].spots.find((entry) => entry.name === spot)?.revealed_by;
}

/** Why a gate opens on what is held, without a bluff, or null while it stays shut. */
export function gateOpens(graph: ClueGraphCase, gate: ClueGraphGate, holds: Holds): string | null {
  if (gate.after !== undefined && !conditionMet(graph, gate.after, holds)) return null;
  if (gate.use !== undefined && conditionMet(graph, gate.use, holds))
    return `show ${conditionWords(graph, gate.use, holds)}`;
  const hint = gate.line?.hinted_by;
  if (hint !== undefined && holds(hint))
    return `line of questioning (hinted by ${hint})`;
  if (!gate.use && !gate.line)
    return gate.after === undefined ? "asked" : `asked once ${conditionWords(graph, gate.after)} are out`;
  return null;
}

/**
 * Why a clue can be reached on what is held, or null if not yet. Presence is
 * not part of it: a character clue still needs a conversation, and evidence a
 * search, which the route search in `clue-graph-route.ts` adds.
 */
export function reachReason(
  graph: ClueGraphCase,
  clue: ClueGraphClue,
  holds: Holds,
): string | null {
  if (clue.reached?.by === "opening") return "given in the opening";
  if (clue.kind === "evidence") {
    const { location, spot } = clue.source;
    const pointer = hiddenBy(graph, location, spot);
    if (pointer !== undefined && !conditionMet(graph, pointer, holds)) return null;
    return spot ? `search ${spot}` : "plain search";
  }
  const { reached } = clue;
  switch (reached.by) {
    case "first_meeting":
      return "said on first meeting";
    case "seen":
      if (reached.subject !== undefined) return `seen when ${reached.subject} comes up`;
      return reached.with !== undefined && conditionMet(graph, reached.with, holds)
        ? `seen with ${conditionWords(graph, reached.with)}`
        : null;
    case "asked":
      return "asked";
    case "gated":
      return gateOpens(graph, reached.gate, holds);
  }
}

/** One reached clue and why, in the order the fixpoint reached it. */
export interface ReachedClue {
  id: string;
  by: string;
}

/**
 * Starting from the opening alone, adds every clue whose way of being reached
 * is already held, sweeping the clues in file order until nothing more is
 * added. A bluff never counts. `without` leaves one clue out, as if never held.
 */
export function reachClues(graph: ClueGraphCase, without?: string): ReachedClue[] {
  const held = new Set<string>();
  const order: ReachedClue[] = [];
  const holds: Holds = (id) => held.has(id);
  let grew = true;
  while (grew) {
    grew = false;
    for (const [id, clue] of Object.entries(graph.clues)) {
      if (held.has(id) || id === without) continue;
      const by = reachReason(graph, clue, holds);
      if (by === null) continue;
      held.add(id);
      order.push({ id, by });
      grew = true;
    }
  }
  return order;
}
