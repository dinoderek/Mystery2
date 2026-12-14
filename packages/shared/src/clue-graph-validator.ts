import { z } from "zod";
import { checkAccounts } from "./clue-graph-account.ts";
import { checkChallenge } from "./clue-graph-challenge.ts";
import { conditionLeaves, conditionMet, conditionParts, has, reachClues } from "./clue-graph-reach.ts";
import { cheapestRoute } from "./clue-graph-route.ts";
import { checkStory } from "./clue-graph-story.ts";
import {
  AUTHORED_LINK_FIELDS,
  ClueGraphCaseSchema,
  type ClueGraphCase,
  type ClueGraphClue,
  type ClueGraphCondition,
} from "./clue-graph-schema.ts";

/**
 * Validates a clue graph case: its shape, the characters' accounts, its
 * references, then the graph checks of `docs/clue-graph.md`, each naming the
 * clue, conclusion, suspect or spot at fault. Throws a ZodError listing every
 * issue.
 */

type IssuePath = (string | number)[];
type Report = (path: IssuePath, message: string) => void;

/** What a reference must name: a clue, optionally of one kind and from one character, never `self`. */
interface Want {
  self: string;
  kind?: ClueGraphClue["kind"];
  from?: string;
  false?: true;
}

/** Each part of a condition with its path: a list's by index, `any` and `all` under their key. */
function partsAt(path: IssuePath, condition: Exclude<ClueGraphCondition, string>): [IssuePath, ClueGraphCondition][] {
  const at = Array.isArray(condition) ? path : [...path, "all" in condition ? "all" : "any"];
  return conditionParts(condition).parts.map((part, index) => [[...at, index], part]);
}

class References {
  private readonly graph: ClueGraphCase;
  private readonly report: Report;
  ok = true;

  constructor(graph: ClueGraphCase, report: Report) {
    this.graph = graph;
    this.report = report;
  }

  fail(path: IssuePath, message: string) {
    this.ok = false;
    this.report(path, message);
  }

  location(path: IssuePath, value: string) {
    if (!has(this.graph.locations, value))
      this.fail(path, `Reference "${value}" must name a location`);
  }

  character(path: IssuePath, value: string) {
    if (!has(this.graph.characters, value))
      this.fail(path, `Reference "${value}" must name a character`);
  }

  private fits(value: string, want: Want): boolean {
    const target = has(this.graph.clues, value) ? this.graph.clues[value] : undefined;
    return (
      target !== undefined &&
      value !== want.self &&
      (!want.kind || target.kind === want.kind) &&
      (!want.from || ("character" in target.source && target.source.character === want.from)) &&
      (!want.false || (target.kind === "statement" && !target.truth))
    );
  }

  private static needs(want: Want): string {
    return [want.false ? "false" : "", want.kind ?? "clue", want.from ? `from "${want.from}"` : ""]
      .filter(Boolean)
      .join(" ");
  }

  /** A clue, optionally of one kind and from one character, never `self`. */
  clue(path: IssuePath, value: string, want: Want) {
    const fits = this.fits(value, want);
    if (!fits) this.fail(path, `Reference "${value}" must name another ${References.needs(want)}`);
    return fits;
  }

  /**
   * A condition: each id a clue that fits `want`, or a conclusion every clue
   * of which does, the clue itself aside, which the shape check reports.
   */
  condition(path: IssuePath, condition: ClueGraphCondition, want: Want) {
    if (typeof condition !== "string") {
      for (const [at, part] of partsAt(path, condition)) this.condition(at, part, want);
      return;
    }
    if (!has(this.graph.conclusions, condition)) return this.clue(path, condition, want);
    // A conclusion's own references are checked with its rule; here, whom it rests on, and
    // never the culprit: talk state would hand its text to a narrator.
    const followed = new Set<string>();
    conditionLeaves(this.graph, condition, new Set(), followed);
    const culprit = [...followed].find((id) => this.graph.conclusions[id].culprit !== undefined);
    if (culprit !== undefined)
      this.fail(path, `Conclusion "${condition}" names the culprit through "${culprit}"; only a conclusion's rule may`);
    if (!want.kind && !want.from) return;
    const leaves = [...conditionLeaves(this.graph, condition)].filter((leaf) => has(this.graph.clues, leaf));
    const stray = leaves.find((leaf) => leaf !== want.self && !this.fits(leaf, want));
    if (stray !== undefined)
      this.fail(path, `Conclusion "${condition}" rests on "${stray}", which is not another ${References.needs(want)}`);
  }

  rule(path: IssuePath, rule: ClueGraphCondition) {
    if (typeof rule !== "string") {
      for (const [at, part] of partsAt(path, rule)) this.rule(at, part);
      return;
    }
    if (!has(this.graph.clues, rule) && !has(this.graph.conclusions, rule))
      this.fail(path, `Reference "${rule}" must name a clue or conclusion`);
  }
}

function isTrue(clue: ClueGraphClue): boolean {
  return clue.kind !== "statement" || clue.truth;
}

function checkAuthoredLinks(refs: References, graph: ClueGraphCase, id: string, clue: ClueGraphClue) {
  for (const field of AUTHORED_LINK_FIELDS) {
    clue[field]?.forEach((targetId, index) => {
      const path = ["clues", id, field, index];
      if (!refs.clue(path, targetId, { self: id })) return;
      const target = graph.clues[targetId];
      if (AUTHORED_LINK_FIELDS.some((key) => target[key]?.includes(id)))
        refs.fail(path, `Link to "${targetId}" is stated in both directions`);
      if (field === "contradicts" && isTrue(clue) && isTrue(target))
        refs.fail(path, `A contradiction with "${targetId}" needs at least one false statement`);
      if (field === "confirms" && isTrue(clue) !== isTrue(target))
        refs.fail(path, `Confirmation with "${targetId}" needs two true clues or two false statements`);
    });
  }
}

function checkClueReferences(
  refs: References,
  id: string,
  clue: ClueGraphClue,
  graph: ClueGraphCase,
) {
  const path = ["clues", id];
  checkAuthoredLinks(refs, graph, id, clue);
  if (clue.kind === "evidence") {
    const { location, spot } = clue.source;
    refs.location([...path, "source", "location"], location);
    const known = has(graph.locations, location);
    if (known && spot !== undefined && !graph.locations[location].spots.some((entry) => entry.name === spot))
      refs.fail([...path, "source", "spot"], `Spot "${spot}" must be one of "${location}"'s spots`);
    return;
  }
  const from = clue.source.character;
  refs.character([...path, "source", "character"], from);
  const { reached } = clue;
  const at = [...path, "reached"];
  if (reached.by === "seen" && reached.with !== undefined)
    refs.condition([...at, "with"], reached.with, { self: id, kind: "statement", from });
  if (reached.by === "gated") {
    const { gate } = reached;
    // A self-reference in `after` is reported as a cycle, with the others.
    if (gate.after !== undefined)
      refs.condition([...at, "gate", "after"], gate.after, { self: "", from });
    if (gate.use !== undefined) refs.condition([...at, "gate", "use"], gate.use, { self: id });
    if (gate.line?.hinted_by !== undefined)
      refs.clue([...at, "gate", "line", "hinted_by"], gate.line.hinted_by, {
        self: id,
        kind: "tell",
        from,
      });
  }
  if (clue.kind === "statement")
    (clue.takes_back ?? []).forEach((target, index) =>
      refs.clue([...path, "takes_back", index], target, {
        self: id,
        kind: "statement",
        from,
        false: true,
      }),
    );
}

/** The timeline's event IDs; an ID listed twice is reported. */
function timelineEvents(graph: ClueGraphCase, refs: References): Set<string> {
  const events = new Set<string>();
  graph.truth.timeline.forEach((entry, index) => {
    if (typeof entry === "string") return;
    if (events.has(entry.id)) refs.fail(["truth", "timeline", index, "id"], `Timeline event "${entry.id}" is listed twice`);
    events.add(entry.id);
  });
  return events;
}

function checkReferences(graph: ClueGraphCase, report: Report): boolean {
  const refs = new References(graph, report);
  refs.location(["opening", "location"], graph.opening.location);
  const events = timelineEvents(graph, refs);
  for (const [id, clue] of Object.entries(graph.clues))
    if (clue.event !== undefined && !events.has(clue.event))
      refs.fail(["clues", id, "event"], `Reference "${clue.event}" must name a timeline event`);
  for (const [id, character] of Object.entries(graph.characters)) {
    refs.location(["characters", id, "location"], character.location);
    for (const other of Object.keys(character.views ?? {}))
      if (other === id || !has(graph.characters, other))
        refs.fail(["characters", id, "views", other], `Reference "${other}" must name another character`);
  }
  graph.cover?.locations?.forEach((location, index) => refs.location(["cover", "locations", index], location));
  graph.cover?.characters?.forEach((character, index) => refs.character(["cover", "characters", index], character));
  for (const [id, location] of Object.entries(graph.locations)) {
    const names = new Set<string>();
    location.spots.forEach((spot, index) => {
      if (names.has(spot.name))
        refs.fail(["locations", id, "spots", index, "name"], `Spot "${spot.name}" is listed twice`);
      names.add(spot.name);
      if (spot.revealed_by !== undefined)
        refs.condition(["locations", id, "spots", index, "revealed_by"], spot.revealed_by, { self: "" });
    });
  }
  for (const [id, clue] of Object.entries(graph.clues))
    checkClueReferences(refs, id, clue, graph);
  for (const [id, conclusion] of Object.entries(graph.conclusions)) {
    if (has(graph.clues, id))
      refs.fail(["conclusions", id], `Conclusion "${id}" shares its ID with a clue`);
    refs.rule(["conclusions", id, "rule"], conclusion.rule);
    const named = conclusion.clears ?? conclusion.culprit;
    if (named !== undefined) refs.character(["conclusions", id], named);
  }
  return refs.ok && checkRoles(graph, report);
}

function checkRoles(graph: ClueGraphCase, report: Report): boolean {
  let ok = true;
  const culprits = Object.keys(graph.characters).filter(
    (id) => graph.characters[id].role === "culprit",
  );
  if (culprits.length !== 1) {
    ok = false;
    report(["characters"], `Exactly one character is the culprit, not ${culprits.length}`);
  }
  const naming = Object.keys(graph.conclusions).filter(
    (id) => graph.conclusions[id].culprit !== undefined,
  );
  if (naming.length !== 1) {
    ok = false;
    report(["conclusions"], `Exactly one conclusion names the culprit, not ${naming.length}`);
  }
  for (const [id, conclusion] of Object.entries(graph.conclusions)) {
    if (conclusion.culprit !== undefined && conclusion.culprit !== culprits[0]) {
      ok = false;
      report(["conclusions", id, "culprit"], `Conclusion "${id}" must name the culprit`);
    }
    const cleared =
      conclusion.clears !== undefined && has(graph.characters, conclusion.clears)
        ? graph.characters[conclusion.clears]
        : undefined;
    if (cleared && cleared.role !== "suspect") {
      ok = false;
      report(["conclusions", id, "clears"], `Conclusion "${id}" must clear a suspect`);
    }
  }
  return ok && checkConclusionCycles(graph, report);
}

/** The ids a condition names itself, not through the conclusions it names. */
function directParts(rule: ClueGraphCondition): string[] {
  if (typeof rule === "string") return [rule];
  return conditionParts(rule).parts.flatMap(directParts);
}

/** A ring of links back to `start`, as the path round it, or null. */
function findCycle(start: string, links: (id: string) => string[]): string[] | null {
  const visited = new Set<string>();
  const walk = (id: string, trail: string[]): string[] | null => {
    for (const next of links(id)) {
      if (next === start) return [...trail, next];
      if (visited.has(next)) continue;
      visited.add(next);
      const ring = walk(next, [...trail, next]);
      if (ring) return ring;
    }
    return null;
  };
  return walk(start, [start]);
}

function checkConclusionCycles(graph: ClueGraphCase, report: Report): boolean {
  let ok = true;
  for (const id of Object.keys(graph.conclusions)) {
    const ring = findCycle(id, (node) =>
      has(graph.conclusions, node) ? directParts(graph.conclusions[node].rule) : [],
    );
    if (ring) {
      ok = false;
      report(["conclusions", id, "rule"], `Conclusion "${id}" rests on itself: ${ring.join(" → ")}`);
    }
  }
  return ok;
}

/** The clues a clue's `after` rests on, through the conclusions it names. */
function after(graph: ClueGraphCase, clue: ClueGraphClue): string[] {
  if (clue.kind === "evidence" || clue.reached.by !== "gated" || clue.reached.gate.after === undefined) return [];
  return [...conditionLeaves(graph, clue.reached.gate.after)].filter((id) => has(graph.clues, id));
}

/** The condition fields of a clue, beyond `after`, with their paths. */
function conditionsOf(graph: ClueGraphCase, id: string, clue: ClueGraphClue): [IssuePath, ClueGraphCondition][] {
  if (clue.kind === "evidence") {
    const { location, spot } = clue.source;
    const index = graph.locations[location].spots.findIndex((entry) => entry.name === spot);
    const pointer = index === -1 ? undefined : graph.locations[location].spots[index].revealed_by;
    return pointer === undefined ? [] : [[["locations", location, "spots", index, "revealed_by"], pointer]];
  }
  const { reached } = clue;
  const at = ["clues", id, "reached"];
  if (reached.by === "seen" && reached.with !== undefined) return [[[...at, "with"], reached.with]];
  if (reached.by === "gated" && reached.gate.use !== undefined) return [[[...at, "gate", "use"], reached.gate.use]];
  return [];
}

/** A condition on a clue that names a conclusion resting on that clue: the inference needs its own clue. */
function checkOwnInference(graph: ClueGraphCase, id: string, clue: ClueGraphClue, report: Report) {
  for (const [path, condition] of conditionsOf(graph, id, clue))
    for (const named of directParts(condition))
      if (has(graph.conclusions, named) && conditionLeaves(graph, named).has(id))
        report(path, `Clue "${id}" waits on conclusion "${named}", which needs "${id}" itself`);
}

function checkShape(graph: ClueGraphCase, report: Report) {
  const spots = new Map<string, string[]>();
  for (const [id, clue] of Object.entries(graph.clues)) {
    checkOwnInference(graph, id, clue, report);
    if (clue.kind === "evidence") {
      // Evidence given in the opening is in no search.
      if (clue.reached?.by === "opening") continue;
      const place = JSON.stringify([clue.source.location, clue.source.spot ?? null]);
      spots.set(place, [...(spots.get(place) ?? []), id]);
      continue;
    }
    const ring = findCycle(id, (node) => after(graph, graph.clues[node]));
    if (ring)
      report(["clues", id, "reached", "gate", "after"], `Clue "${id}" needs itself first: ${ring.join(" → ")}`);
    const { reached } = clue;
    if (reached.by === "gated" && reached.gate.line && reached.gate.line.hinted_by === undefined)
      report(["clues", id, "reached", "gate", "line"], `Clue "${id}" has a worded gate with no tell that hints at it`);
  }
  for (const [place, ids] of spots) {
    if (ids.length < 2) continue;
    const [location, spot] = JSON.parse(place) as [string, string | null];
    const where = spot === null ? `The plain search at "${location}"` : `Spot "${spot}" at "${location}"`;
    report(["locations", location], `${where} holds more than one clue: ${ids.join(", ")}`);
  }
}

/** A statement taken back must be reachable without the clue that takes it back. */
function checkRetractionOrder(graph: ClueGraphCase, reached: Set<string>, report: Report) {
  for (const [id, clue] of Object.entries(graph.clues)) {
    if (clue.kind !== "statement" || !clue.takes_back || !reached.has(id)) continue;
    const before = new Set(reachClues(graph, id).map((entry) => entry.id));
    for (const target of clue.takes_back)
      if (reached.has(target) && !before.has(target))
        report(["clues", id, "takes_back"], `Clue "${id}" takes back "${target}", which is only reached after it`);
  }
}

function checkGraph(graph: ClueGraphCase, report: Report, story: boolean) {
  checkShape(graph, report);
  const reached = new Set(reachClues(graph).map((entry) => entry.id));
  const holds = (id: string) => reached.has(id);
  for (const [id, clue] of Object.entries(graph.clues)) {
    if (!reached.has(id)) report(["clues", id], `Clue "${id}" is never reached from the opening`);
    if (clue.kind !== "statement" || clue.truth) continue;
    const backed = Object.entries(graph.clues).some(
      ([other, by]) => reached.has(other) && by.kind === "statement" && by.takes_back?.includes(id),
    );
    if (!backed)
      report(["clues", id], `False statement "${id}" has no reachable clue that takes it back`);
  }
  checkRetractionOrder(graph, reached, report);
  for (const [id, conclusion] of Object.entries(graph.conclusions))
    if (!conditionMet(graph, conclusion.rule, holds))
      report(["conclusions", id], `Conclusion "${id}" cannot be reached`);
  for (const [id, character] of Object.entries(graph.characters)) {
    const cleared = Object.values(graph.conclusions).some((conclusion) => conclusion.clears === id);
    if (character.role === "suspect" && !cleared)
      report(["characters", id], `Suspect "${id}" has no conclusion that clears them`);
  }
  const [culprit, conclusion] = Object.entries(graph.conclusions).find(
    ([, value]) => value.culprit !== undefined,
  )!;
  if (conditionMet(graph, conclusion.rule, holds) && cheapestRoute(graph, conclusion.rule) === null)
    report(["conclusions", culprit, "rule"], `Conclusion "${culprit}" has no route without a bluff`);
  if (story) checkChallenge(graph, checkStory(graph, reached, report), report);
}

export interface ValidateOptions {
  /**
   * The story, account and challenge checks, for an authored case
   * (`clue-graph-story.ts`, `clue-graph-account.ts`, `clue-graph-challenge.ts`,
   * which also requires the fields the story principles read); on by default. A saved game's snapshot leaves
   * them out: they judge how good a case is, not whether a game started on it
   * can be played, and a stricter check must not lock a saved game out.
   */
  story?: boolean;
}

/** Shape, references and graph checks; returns the typed case or throws ZodError. */
export function validateClueGraph(value: unknown, { story = true }: ValidateOptions = {}): ClueGraphCase {
  const graph = ClueGraphCaseSchema.parse(value);
  const issues: z.ZodIssue[] = [];
  const report: Report = (path, message) =>
    issues.push({ code: z.ZodIssueCode.custom, path, message });
  if (story) checkAccounts(graph, report);
  if (checkReferences(graph, report)) checkGraph(graph, report, story);
  if (issues.length > 0) throw new z.ZodError(issues);
  return graph;
}

