import { conditionMet, conditionParts, has } from "./clue-graph-reach.ts";
import type { ClueGraphCase, ClueGraphCondition } from "./clue-graph-schema.ts";
import { measureDifficulty } from "./clue-graph-difficulty.ts";
import { culpritConclusion, MAX_ROUTES, type CulpritRoute } from "./clue-graph-story.ts";
import type { ClueGraphDifficulty } from "./clue-graph-sizes.ts";

/**
 * The checks code owns among the story principles' questions
 * (`packages/shared/prompts/principles.md`), on an authored case: the fields
 * they read are there, the decisive fact is on every route and earned, the
 * culprit hid the deed as well as the difficulty asks, and the case measures
 * the difficulty it states (`docs/clue-graph.md`, "Validation"). The validator
 * runs them after the story checks; each report names the field at fault.
 */

type IssuePath = (string | number)[];
type Report = (path: IssuePath, message: string) => void;

/**
 * How many parts of the deed the culprit hides at each difficulty: deed events
 * marked concealed, or whose every trace is earned. The bands' own counts
 * (`clue-graph-difficulty.ts`): none, one, two.
 */
export const HIDDEN_DEED_PARTS: Record<ClueGraphDifficulty, number> = { easy: 0, medium: 1, hard: 2 };

/**
 * Whether a clue is earned, never free: behind a gate, in a hidden spot that
 * the opening does not already reveal, or a lie, which counts only once it is
 * caught.
 */
export function isEarned(graph: ClueGraphCase, id: string): boolean {
  const clue = graph.clues[id];
  if (clue.kind === "evidence") {
    const { location, spot } = clue.source;
    if (spot === undefined || clue.reached?.by === "opening") return false;
    const pointer = graph.locations[location].spots.find((each) => each.name === spot)?.revealed_by;
    const opening = (other: string) => has(graph.clues, other) && graph.clues[other].reached?.by === "opening";
    return pointer !== undefined && !conditionMet(graph, pointer, opening);
  }
  if (clue.kind === "tell") return false;
  return clue.reached.by === "gated" || !clue.truth;
}

/** The clue sets that meet `condition`, through conclusions, leaving out every decisive clue and conclusion. */
function waysWithout(graph: ClueGraphCase, condition: ClueGraphCondition, followed: ReadonlySet<string> = new Set()): Set<string>[] {
  if (typeof condition === "string") {
    if (has(graph.conclusions, condition)) {
      const conclusion = graph.conclusions[condition];
      if (conclusion.decisive || followed.has(condition)) return [];
      return waysWithout(graph, conclusion.rule, new Set(followed).add(condition));
    }
    return has(graph.clues, condition) && graph.clues[condition].decisive ? [] : [new Set([condition])];
  }
  const split = conditionParts(condition);
  const each = split.parts.map((part) => waysWithout(graph, part, followed));
  const sets =
    split.match === "any"
      ? each.flat()
      : each.reduce((left, right) => left.flatMap((a) => right.map((b) => new Set([...a, ...b]))), [new Set<string>()]);
  return sets.slice(0, MAX_ROUTES);
}

/** The clue sets that meet `condition`, through conclusions, each expanded to its clues. */
function ways(graph: ClueGraphCase, condition: ClueGraphCondition, followed: ReadonlySet<string> = new Set()): Set<string>[] {
  if (typeof condition === "string") {
    if (!has(graph.conclusions, condition)) return [new Set([condition])];
    if (followed.has(condition)) return [];
    return ways(graph, graph.conclusions[condition].rule, new Set(followed).add(condition));
  }
  const split = conditionParts(condition);
  const each = split.parts.map((part) => ways(graph, part, followed));
  const sets =
    split.match === "any"
      ? each.flat()
      : each.reduce((left, right) => left.flatMap((a) => right.map((b) => new Set([...a, ...b]))), [new Set<string>()]);
  return sets.slice(0, MAX_ROUTES);
}

/**
 * The fields the principles' checks read, which every authored case carries:
 * its difficulty, a timeline of events with IDs and the deed marked, a clue
 * given in the opening, a decisive fact, and each character's `views` and
 * `about`. False when one is missing, so the checks that read them wait.
 */
export function checkAuthoredFields(graph: ClueGraphCase, report: Report): boolean {
  let ok = true;
  const fail = (path: IssuePath, message: string) => {
    ok = false;
    report(path, message);
  };
  if (graph.metadata.difficulty === undefined)
    fail(["metadata", "difficulty"], "An authored case states its difficulty: easy, medium or hard");
  graph.truth.timeline.forEach((entry, index) => {
    if (typeof entry === "string")
      fail(["truth", "timeline", index], 'An authored timeline entry is an event, {"id", "fact"}, so clues can name it');
  });
  if (!graph.truth.timeline.some((entry) => typeof entry !== "string" && entry.deed))
    fail(["truth", "timeline"], "No timeline event is marked as the deed (deed: true)");
  const clues = Object.values(graph.clues);
  if (!clues.some((clue) => clue.reached?.by === "opening"))
    fail(["clues"], 'No clue is given in the opening (reached: {"by": "opening"}): what in it bears on the answer is declared as a clue');
  const decisive = [...clues, ...Object.values(graph.conclusions)].some((each) => each.decisive);
  if (!decisive) fail(["clues"], "No clue or conclusion is marked decisive: the fact that singles out the culprit");
  for (const [id, character] of Object.entries(graph.characters)) {
    if (character.views === undefined || Object.keys(character.views).length === 0)
      fail(["characters", id, "views"], `Character "${id}" has no views: one short opinion of each other character they know`);
    if (character.about === undefined)
      fail(["characters", id, "about"], `Character "${id}" has no about: timeless facts about themselves and their world`);
  }
  return ok;
}

/**
 * The decisive fact: on every route, so that no route to the culprit survives
 * without it, and earned. A decisive conclusion is earned when every way its
 * rule holds has an earned clue.
 */
function checkDecisive(graph: ClueGraphCase, report: Report) {
  for (const [id, clue] of Object.entries(graph.clues))
    if (clue.decisive && !isEarned(graph, id))
      report(
        ["clues", id, "decisive"],
        `Decisive clue "${id}" is free: the fact that singles out the culprit is earned, behind a gate, in a hidden spot or a lie to catch`,
      );
  for (const [id, conclusion] of Object.entries(graph.conclusions)) {
    if (!conclusion.decisive) continue;
    const free = ways(graph, conclusion.rule).find((way) => ![...way].some((clue) => has(graph.clues, clue) && isEarned(graph, clue)));
    if (free)
      report(
        ["conclusions", id, "decisive"],
        `Decisive conclusion "${id}" holds on free clues alone (${[...free].join(", ")}): one of them must be earned, behind a gate, in a hidden spot or a lie to catch`,
      );
  }
  const culprit = culpritConclusion(graph);
  for (const way of waysWithout(graph, graph.conclusions[culprit].rule))
    report(
      ["conclusions", culprit, "rule"],
      `A route to the culprit holds no decisive fact: ${[...way].join(", ")}; every route holds one, and none survives without it`,
    );
}

/**
 * The deed: each deed event is traced by a clue or marked concealed, never
 * both, at least one is traced, and the culprit hides as many parts of it as
 * the difficulty asks (`HIDDEN_DEED_PARTS`).
 */
function checkConcealment(graph: ClueGraphCase, difficulty: ClueGraphDifficulty, report: Report) {
  const traces = new Map<string, string[]>();
  for (const [id, clue] of Object.entries(graph.clues))
    if (clue.event !== undefined) traces.set(clue.event, [...(traces.get(clue.event) ?? []), id]);
  let hidden = 0;
  let traced = 0;
  graph.truth.timeline.forEach((entry, index) => {
    if (typeof entry === "string" || !entry.deed) return;
    const by = traces.get(entry.id) ?? [];
    const at = ["truth", "timeline", index];
    if (entry.concealed && by.length > 0)
      report([...at, "concealed"], `Deed event "${entry.id}" is marked concealed, but ${by.join(", ")} trace it`);
    else if (!entry.concealed && by.length === 0)
      report(at, `Deed event "${entry.id}" has no clue that traces it (event) and is not marked concealed`);
    if (by.length > 0) traced += 1;
    if (entry.concealed || (by.length > 0 && by.every((id) => isEarned(graph, id)))) hidden += 1;
  });
  const deeds = graph.truth.timeline.filter((entry) => typeof entry !== "string" && entry.deed).length;
  if (deeds > 0 && traced === 0)
    report(["truth", "timeline"], "Every deed event is concealed: the deed leaves no trace to find");
  const wanted = HIDDEN_DEED_PARTS[difficulty];
  if (hidden < wanted)
    report(
      ["truth", "timeline"],
      `A ${difficulty} case hides at least ${wanted} part${wanted === 1 ? "" : "s"} of the deed (a deed event concealed, or every trace of it earned); this one hides ${hidden}`,
    );
}

/** The band the case measures, against the difficulty it states. */
function checkBand(graph: ClueGraphCase, routes: CulpritRoute[], difficulty: ClueGraphDifficulty, report: Report) {
  const measured = measureDifficulty(graph, routes);
  if (measured === null || measured.band === difficulty) return;
  report(
    ["metadata", "difficulty"],
    `The case measures ${measured.band} (barriers ${measured.barriers}, lies ${measured.lies}, depth ${measured.depth} at the fewest); metadata.difficulty says ${difficulty}`,
  );
}

/** The principles' code checks on an authored case, once the fields they read are there. */
export function checkChallenge(graph: ClueGraphCase, routes: CulpritRoute[], report: Report) {
  if (!checkAuthoredFields(graph, report)) return;
  const difficulty = graph.metadata.difficulty!;
  checkDecisive(graph, report);
  checkConcealment(graph, difficulty, report);
  checkBand(graph, routes, difficulty, report);
}
