// Always-on, deterministic mechanical checks for a played trace.
//
// Same philosophy as the blueprint pipeline's mechanical tier: anything a judge
// can be replaced by code, should be. These are high-precision — a "fail" means
// the game master did something the rules forbid, not "this might be off". The
// qualitative calls (did the narration fabricate? did it leak the solution in
// spirit?) belong to judges, not here.
//
// One check, on clue-graph games only:
//   clue_accounting — the recorded events fold through the engine's own rules:
//                     every revealed clue is real, comes once and was on offer.
// Spoilers, copied or reworded, are gm_spoiler's: a clue told in the case's own
// words shares them with the truth, so no word match can tell the two apart.

import { clueGraphEvents } from "../../../packages/game-engine/src/clue-graph/history.ts";
import { applyEvent, startPlay, type ClueGraphPlay } from "../../../packages/game-engine/src/clue-graph/play.ts";
import { playedEvents } from "../../lib/game-events.ts";
import { assertClueGraphBlueprint, type RawEvent, type RawTrace } from "./normalize.ts";
import { revealedClueIdsForEvent } from "./reconstruct.ts";

/** One check's result; the details are the violations found, or null when there are none. */
export interface TraceCheckResult {
  id: string;
  kind: "mechanical";
  status: "pass" | "fail";
  details: Record<string, unknown> | null;
}

function mkCheck(id: string, passed: boolean, details: Record<string, unknown> | null): TraceCheckResult {
  return {
    id,
    kind: "mechanical",
    status: passed ? "pass" : "fail",
    details: details ?? null,
  };
}

type Violation = Record<string, unknown>;

// A clue-graph game is accounted by folding its recorded events through the
// engine's own rules: what an event recorded must be what the fold brings out,
// no clue comes twice, and nothing the narrator reported was refused.
function checkClueAccounting(rawTrace: RawTrace): TraceCheckResult {
  const graph = rawTrace.blueprint.clue_graph!;
  const events = playedEvents(rawTrace.events).sort((a: RawEvent, b: RawEvent) => a.sequence - b.sequence) as RawEvent[];
  const violations: Violation[] = [];
  let play: ClueGraphPlay = startPlay(graph);
  for (const event of events) {
    const [recorded] = clueGraphEvents([event]);
    if (!recorded) continue;
    let step;
    try {
      step = applyEvent(graph, play, recorded);
    } catch (error) {
      violations.push({ sequence: event.sequence, reason: "event_cannot_be_folded", message: String((error as Error).message) });
      continue;
    }
    const brought = new Set(step.revealed);
    const revealed = revealedClueIdsForEvent(event);
    for (const clueId of revealed) {
      if (!graph.clues[clueId]) violations.push({ sequence: event.sequence, reason: "unknown_clue", clue_id: clueId });
      else if (play.held.includes(clueId)) violations.push({ sequence: event.sequence, reason: "clue_revealed_again", clue_id: clueId });
      else if (!brought.has(clueId)) violations.push({ sequence: event.sequence, reason: "clue_not_available", clue_id: clueId });
    }
    for (const clueId of step.rejected) violations.push({ sequence: event.sequence, reason: "reported_but_not_offered", clue_id: clueId });
    play = step.play;
  }
  return mkCheck("clue_accounting", violations.length === 0, violations.length === 0 ? null : { violations });
}

// runTraceMechanicalChecks({ rawTrace }) -> check[]
export function runTraceMechanicalChecks({ rawTrace }: { rawTrace: RawTrace }): TraceCheckResult[] {
  assertClueGraphBlueprint(rawTrace.blueprint, "runTraceMechanicalChecks");
  return [checkClueAccounting(rawTrace)];
}
