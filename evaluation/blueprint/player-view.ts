/**
 * The player's view of a clue-graph case, for the judge that reads each step
 * with only what the player would hold at that point (`cg_step_sense`).
 *
 * The case is played in waves. Wave 0 is every clue reachable from the
 * opening alone; wave n, every clue reachable once waves 0 to n-1 are held,
 * never by a bluff (`reachReason` in `packages/shared/src/clue-graph-reach.ts`).
 * A clue's wave is the earliest point it can be had, so the clues before it
 * are the most the player can hold when they take it.
 *
 * A step is a clue the player must do something to get beyond being there:
 * open its gate, or search a hidden spot. Each lists its leads, the held clues
 * that point the way, with their facts, a conclusion a condition names giving
 * the clues it rests on; a tell seen with a held statement is in hand with it. First words, answers to questions, tells seen on the spot
 * and searches of a visible spot are free, and are not steps.
 */

import { MIN_READING_AGE } from "../../packages/shared/src/age-profile.ts";
import { conditionLeaves, conditionMet, has, reachReason } from "../../packages/shared/src/clue-graph-reach.ts";
import {
  ClueGraphCaseSchema,
  type ClueGraphCase,
  type ClueGraphCondition,
} from "../../packages/shared/src/clue-graph-schema.ts";

/** What a lead does for its step: is shown, hints at a line, must be out first, or points at a hidden spot. */
export type LeadRole = "show" | "hint" | "after" | "pointer";

export interface Lead {
  /** A clue id. */
  id: string;
  role: LeadRole;
  fact: string;
}

export interface Step {
  /** The clue the step gives. */
  clue_id: string;
  wave: number;
  /** `gate`: open the character's gate; `hidden_spot`: search a spot hidden until its pointer is held. */
  way: "gate" | "hidden_spot";
  /** Whose clue it is, or where it is found. */
  from: { character: string } | { location: string; spot: string };
  /** A gate's line of questioning. */
  line?: string;
  /** A gate that cannot be bluffed. */
  physical?: true;
  leads: Lead[];
}

export interface PlayerView {
  /** The youngest reader the game supports: a case has no age of its own, so every case is judged for them. */
  reading_age: number;
  /** Clue ids by wave: what the player can hold, in order. */
  waves: string[][];
  steps: Step[];
}

/** Every clue's wave, from the opening; a clue never reached has none. */
export function clueWaves(graph: ClueGraphCase): string[][] {
  const held = new Set<string>();
  const waves: string[][] = [];
  for (;;) {
    const before = new Set(held);
    const holds = (id: string) => before.has(id);
    const wave = Object.entries(graph.clues)
      .filter(([id, clue]) => !before.has(id) && reachReason(graph, clue, holds) !== null)
      .map(([id]) => id);
    if (wave.length === 0) return waves;
    for (const id of wave) held.add(id);
    waves.push(wave);
  }
}

function hiddenSpot(graph: ClueGraphCase, location: string, spot: string | undefined) {
  if (spot === undefined || !has(graph.locations, location)) return undefined;
  return graph.locations[location].spots.find((entry) => entry.name === spot && entry.revealed_by !== undefined);
}

/** The step a clue is, with the leads held before its wave, or null for a free clue. */
function stepOf(graph: ClueGraphCase, id: string, wave: number, held: (id: string) => boolean): Step | null {
  const clue = graph.clues[id];
  const lead = (lead: string, role: LeadRole): Lead => ({ id: lead, role, fact: graph.clues[lead].fact });
  const leads = (condition: ClueGraphCondition | undefined, role: LeadRole): Lead[] =>
    condition === undefined ? [] : [...conditionLeaves(graph, condition)].filter(held).map((leaf) => lead(leaf, role));
  if (clue.kind === "evidence") {
    const { location, spot } = clue.source;
    const hidden = hiddenSpot(graph, location, spot);
    if (!hidden?.revealed_by) return null;
    return { clue_id: id, wave, way: "hidden_spot", from: { location, spot: hidden.name }, leads: leads(hidden.revealed_by, "pointer") };
  }
  const from = { character: clue.source.character };
  const { reached } = clue;
  if (reached.by !== "gated") return null;
  const { gate } = reached;
  const pointing = [
    ...leads(gate.after, "after"),
    ...leads(gate.use, "show"),
    ...(gate.line?.hinted_by !== undefined && held(gate.line.hinted_by) ? [lead(gate.line.hinted_by, "hint")] : []),
  ];
  return {
    clue_id: id,
    wave,
    way: "gate",
    from,
    ...(gate.line ? { line: gate.line.text } : {}),
    ...(gate.physical ? { physical: true as const } : {}),
    leads: pointing,
  };
}

/**
 * Whether a clue is in hand before a wave: held in an earlier one, or a tell
 * seen on the spot, which shows with its statement or whenever its subject
 * comes up, so it counts as soon as that statement is held.
 */
function inHand(graph: ClueGraphCase, before: Set<string>) {
  return (id: string): boolean => {
    if (before.has(id)) return true;
    const clue = has(graph.clues, id) ? graph.clues[id] : undefined;
    if (clue?.kind !== "tell" || clue.reached.by !== "seen") return false;
    return clue.reached.with === undefined || conditionMet(graph, clue.reached.with, (other) => before.has(other));
  };
}

/** The player's view of a case: its waves, and each step with what leads to it. */
export function playerView(graph: ClueGraphCase): PlayerView {
  const waves = clueWaves(graph);
  const steps: Step[] = [];
  const held = new Set<string>();
  waves.forEach((wave, index) => {
    const before = new Set(held);
    for (const id of wave) {
      const step = stepOf(graph, id, index, inHand(graph, before));
      if (step) steps.push(step);
    }
    for (const id of wave) held.add(id);
  });
  return { reading_age: MIN_READING_AGE, waves, steps };
}

/** The step ids of a case as read from its file: none for a file that is not a case. */
export function stepIds(candidate: unknown): Set<string> {
  const parsed = ClueGraphCaseSchema.safeParse(candidate);
  return new Set(parsed.success ? playerView(parsed.data).steps.map((step) => step.clue_id) : []);
}
