import { conditionMet, conditionParts, has } from "./clue-graph-reach.ts";
import type { ClueGraphCase, ClueGraphCondition } from "./clue-graph-schema.ts";
import type { ClueGraphDifficulty } from "./clue-graph-sizes.ts";
import { culpritConclusion, culpritConfession, culpritRoutes, type CulpritRoute } from "./clue-graph-story.ts";

/**
 * How hard a case is to solve (`docs/clue-graph.md`, "Difficulty"): three
 * levers, each the minimum over every sound route to the culprit without the
 * confession, and the band they put the case in. Code only: no model, and
 * nothing in play reads it.
 *
 * A route is one of `culpritRoutes`, with every clue it needs on the way,
 * however its gates and hidden spots are opened; each way is measured and the
 * easiest kept:
 *
 * - **Barriers** before the decisive fact: gated clues other than a
 *   retraction, and clues in hidden spots, that the route needs before it
 *   reaches a `decisive` clue or conclusion. The decisive fact's own gate or
 *   spot (for a conclusion, its rule's own clues') is what earns it, not a
 *   barrier before it, so an easy case may hold a decisive fact earned by a
 *   gate or a hidden spot. With no decisive fact on the route, barriers are
 *   counted up to the culprit conclusion.
 * - **Lies** that must be caught: false statements the route holds, and those
 *   a retraction it holds takes back, wherever they fall, so a decisive fact
 *   earned by catching a lie makes the route medium at least.
 * - **Depth**: the longest chain of conclusions the route draws, the culprit
 *   conclusion counted: a conclusion on clues is 1, one resting on that is 2.
 *
 * Bands, per route, the case taking its easiest route's: easy, nothing
 * required; medium, one barrier or caught lie; hard, two, and depth 3.
 */

/** One way through a route: a minimal set of clues that holds it, prerequisites included. */
type Support = ReadonlySet<string>;

/** How many supports each step keeps, smallest first, before the rest are left out. */
const MAX_SUPPORTS = 256;

export interface RouteLevers {
  clues: string[];
  turns: number;
  barriers: number;
  lies: number;
  depth: number;
  band: ClueGraphDifficulty;
}

export interface CaseLevers {
  barriers: number;
  lies: number;
  depth: number;
  band: ClueGraphDifficulty;
  /** Each sound route without the confession, measured. */
  routes: RouteLevers[];
}

const BANDS: readonly ClueGraphDifficulty[] = ["easy", "medium", "hard"];

/** The band one way through a route reaches: barriers and caught lies together, and depth. */
export function bandOf(barriers: number, lies: number, depth: number): ClueGraphDifficulty {
  const obstacles = barriers + lies;
  if (obstacles >= 2 && depth >= 3) return "hard";
  return obstacles >= 1 ? "medium" : "easy";
}

function easiest(bands: ClueGraphDifficulty[]): ClueGraphDifficulty {
  return BANDS[Math.min(...bands.map((band) => BANDS.indexOf(band)))];
}

/** The sets smallest first, without duplicates or supersets of another, at most MAX_SUPPORTS. */
function minimal(sets: Support[]): Support[] {
  const sorted = [...sets].sort((a, b) => a.size - b.size);
  const kept: Support[] = [];
  for (const set of sorted) {
    if (kept.some((smaller) => [...smaller].every((id) => set.has(id)))) continue;
    kept.push(set);
    if (kept.length === MAX_SUPPORTS) break;
  }
  return kept;
}

function joined(left: Support[], right: Support[]): Support[] {
  return minimal(left.flatMap((a) => right.map((b) => new Set([...a, ...b]))));
}

class Supports {
  private readonly graph: ClueGraphCase;
  private readonly without: ReadonlySet<string>;

  constructor(graph: ClueGraphCase, without: ReadonlySet<string>) {
    this.graph = graph;
    this.without = without;
  }

  /** Every minimal way to hold `condition`, through conclusions and what each clue needs first. */
  of(condition: ClueGraphCondition, stack: ReadonlySet<string> = new Set()): Support[] {
    if (typeof condition !== "string") {
      const split = conditionParts(condition);
      const parts = split.parts.map((part) => this.of(part, stack));
      if (split.match === "any") return minimal(parts.flat());
      return parts.reduce((left, right) => joined(left, right));
    }
    // A ring of conditions, which the validator reports, offers no way.
    if (stack.has(condition)) return [];
    const inner = new Set(stack).add(condition);
    if (has(this.graph.conclusions, condition)) return this.of(this.graph.conclusions[condition].rule, inner);
    if (!has(this.graph.clues, condition) || this.without.has(condition)) return [];
    return this.clue(condition, inner).map((set) => new Set([...set, condition]));
  }

  /** What a clue needs held before it, each way it can be reached. */
  private clue(id: string, stack: ReadonlySet<string>): Support[] {
    const clue = this.graph.clues[id];
    const none: Support[] = [new Set()];
    if (clue.reached?.by === "opening") return none;
    if (clue.kind === "evidence") {
      const pointer = spotOf(this.graph, id)?.revealed_by;
      return pointer === undefined ? none : this.of(pointer, stack);
    }
    const { reached } = clue;
    if (reached.by === "seen") return reached.with === undefined ? none : this.of(reached.with, stack);
    if (reached.by !== "gated") return none;
    const { after, use, line } = reached.gate;
    const opening = [
      ...(use === undefined ? [] : this.of(use, stack)),
      ...(line?.hinted_by === undefined ? [] : this.of(line.hinted_by, stack)),
      ...(use === undefined && line === undefined ? none : []),
    ];
    return joined(after === undefined ? none : this.of(after, stack), minimal(opening));
  }
}

function spotOf(graph: ClueGraphCase, id: string) {
  const clue = graph.clues[id];
  if (clue.kind !== "evidence" || clue.source.spot === undefined) return undefined;
  return graph.locations[clue.source.location].spots.find((spot) => spot.name === clue.source.spot);
}

/** A clue held back by a gate (a retraction aside) or a hidden spot. */
function isBarrier(graph: ClueGraphCase, id: string): boolean {
  const clue = graph.clues[id];
  if (clue.kind === "evidence") return spotOf(graph, id)?.revealed_by !== undefined;
  if (clue.reached.by !== "gated") return false;
  return !(clue.kind === "statement" && clue.takes_back);
}

/** The lies a set of clues catches: false statements in it, and those a retraction in it takes back. */
function liesIn(graph: ClueGraphCase, set: Support): number {
  const lies = new Set<string>();
  for (const id of set) {
    const clue = graph.clues[id];
    if (clue.kind !== "statement") continue;
    if (!clue.truth) lies.add(id);
    clue.takes_back?.forEach((target) => lies.add(target));
  }
  return lies.size;
}

/**
 * The barriers on one way through a route before its decisive fact: before
 * the decisive fact that comes cheapest, and with none, before the culprit
 * conclusion, so every barrier on it. A decisive fact's own gate or spot is
 * what earns it, not a barrier before it: a decisive clue's, or for a
 * decisive conclusion, those of the clues its rule names itself.
 */
function barriersIn(graph: ClueGraphCase, supports: Supports, set: Support): number {
  const count = (ids: Iterable<string>, own: ReadonlySet<string> = new Set()) =>
    [...ids].filter((id) => !own.has(id) && isBarrier(graph, id)).length;
  const holds = (id: string) => set.has(id);
  const within = (ways: Support[]) => ways.filter((way) => [...way].every(holds));
  const before: number[] = [];
  for (const id of set)
    if (graph.clues[id].decisive)
      before.push(...within(supports.of(id)).map((way) => count(way, new Set([id]))));
  for (const conclusion of Object.values(graph.conclusions))
    if (conclusion.decisive && conditionMet(graph, conclusion.rule, holds)) {
      const own = namedClues(graph, conclusion.rule);
      before.push(...within(supports.of(conclusion.rule)).map((way) => count(way, own)));
    }
  return before.length > 0 ? Math.min(...before) : count(set);
}

/** The clues a rule names itself, not through another conclusion: a decisive conclusion's own facts. */
function namedClues(graph: ClueGraphCase, condition: ClueGraphCondition): Set<string> {
  if (typeof condition === "string") return has(graph.clues, condition) ? new Set([condition]) : new Set();
  return new Set(conditionParts(condition).parts.flatMap((part) => [...namedClues(graph, part)]));
}

/** The chain of conclusions a condition draws on what is held: the shallowest way an any-of is met. */
function depthOf(
  graph: ClueGraphCase,
  condition: ClueGraphCondition,
  set: Support,
  stack: ReadonlySet<string> = new Set(),
): number {
  const holds = (id: string) => set.has(id);
  if (typeof condition !== "string") {
    const split = conditionParts(condition);
    const met = split.parts.filter((part) => conditionMet(graph, part, holds));
    const depths = met.map((part) => depthOf(graph, part, set, stack));
    if (depths.length === 0) return 0;
    return split.match === "all" ? Math.max(...depths) : Math.min(...depths);
  }
  if (stack.has(condition)) return 0;
  const inner = new Set(stack).add(condition);
  if (has(graph.conclusions, condition)) return 1 + depthOf(graph, graph.conclusions[condition].rule, set, inner);
  if (!has(graph.clues, condition)) return 0;
  const clue = graph.clues[condition];
  if (clue.reached?.by === "opening") return 0;
  if (clue.kind === "evidence") {
    const pointer = spotOf(graph, condition)?.revealed_by;
    return pointer === undefined ? 0 : depthOf(graph, pointer, set, inner);
  }
  const { reached } = clue;
  if (reached.by === "seen") return reached.with === undefined ? 0 : depthOf(graph, reached.with, set, inner);
  if (reached.by !== "gated") return 0;
  const { after, use, line } = reached.gate;
  const ways = [
    ...(use !== undefined && conditionMet(graph, use, holds) ? [depthOf(graph, use, set, inner)] : []),
    ...(line?.hinted_by !== undefined && holds(line.hinted_by) ? [depthOf(graph, line.hinted_by, set, inner)] : []),
  ];
  const opened = ways.length === 0 ? 0 : Math.min(...ways);
  return Math.max(after === undefined ? 0 : depthOf(graph, after, set, inner), opened);
}

function measureRoute(graph: ClueGraphCase, supports: Supports, route: CulpritRoute): RouteLevers | null {
  const rule = graph.conclusions[culpritConclusion(graph)].rule;
  const ways = supports.of({ all: route.clues });
  if (ways.length === 0) return null;
  const measured = ways.map((set) => {
    const barriers = barriersIn(graph, supports, set);
    const lies = liesIn(graph, set);
    // The culprit conclusion is the last link of the chain.
    const depth = 1 + depthOf(graph, rule, set);
    return { barriers, lies, depth, band: bandOf(barriers, lies, depth) };
  });
  return {
    clues: route.clues,
    turns: route.turns!,
    barriers: Math.min(...measured.map((way) => way.barriers)),
    lies: Math.min(...measured.map((way) => way.lies)),
    depth: Math.min(...measured.map((way) => way.depth)),
    band: easiest(measured.map((way) => way.band)),
  };
}

/**
 * The levers and band of a validated case, or null when it has no sound route
 * to the culprit without the confession.
 */
export function measureDifficulty(graph: ClueGraphCase, routes = culpritRoutes(graph)): CaseLevers | null {
  const supports = new Supports(graph, culpritConfession(graph));
  const measured = routes
    .filter((route) => !route.confession && route.turns !== null)
    .map((route) => measureRoute(graph, supports, route))
    .filter((route): route is RouteLevers => route !== null);
  if (measured.length === 0) return null;
  return {
    barriers: Math.min(...measured.map((route) => route.barriers)),
    lies: Math.min(...measured.map((route) => route.lies)),
    depth: Math.min(...measured.map((route) => route.depth)),
    band: easiest(measured.map((route) => route.band)),
    routes: measured,
  };
}
