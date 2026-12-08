/**
 * The routes to the culprit, as the soundness judge (`cg_soundness`) is sent
 * them: each way the culprit conclusion's rule holds (`culpritRoutes` in
 * `packages/shared/src/clue-graph-story.ts`), in its order, named `r1`, `r2`
 * and so on, with the decisive facts it rests on. The judge says, per route,
 * which clues the argument could drop (`./skippable.ts` has the game's
 * accusation judge confirm them) and whether `decisive` is on the right fact.
 */

import { conditionMet } from "../../packages/shared/src/clue-graph-reach.ts";
import type { ClueGraphCase } from "../../packages/shared/src/clue-graph-schema.ts";
import { culpritRoutes } from "../../packages/shared/src/clue-graph-story.ts";
import { validateClueGraph } from "../../packages/shared/src/clue-graph-validator.ts";

export interface JudgeRoute {
  /** `r1`, `r2`, ...: the route's place in `culpritRoutes`. */
  route: string;
  clues: string[];
  /** Whether the route holds the culprit's confession. */
  confession: boolean;
  /** The route's decisive clues, then the decisive conclusions its clues meet. */
  decisive: string[];
}

/** Every route to the culprit, in `culpritRoutes` order. */
export function judgeRoutes(graph: ClueGraphCase): JudgeRoute[] {
  return culpritRoutes(graph).map(({ clues, confession }, index) => {
    const held = new Set(clues);
    const conclusions = Object.entries(graph.conclusions)
      .filter(([, conclusion]) => conclusion.decisive && conditionMet(graph, conclusion.rule, (id) => held.has(id)))
      .map(([id]) => id);
    return {
      route: `r${index + 1}`,
      clues,
      confession,
      decisive: [...clues.filter((id) => graph.clues[id]?.decisive), ...conclusions],
    };
  });
}

/** The route ids of a case as read from its file: none for a file that is not a valid case. */
export function routeIds(candidate: unknown): Set<string> {
  let graph: ClueGraphCase;
  try {
    graph = validateClueGraph(candidate, { story: false });
  } catch {
    // Not a case: the answer can cite no route, and the case check says why.
    return new Set();
  }
  return new Set(judgeRoutes(graph).map(({ route }) => route));
}
