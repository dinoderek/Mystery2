import { describe, expect, it } from "vitest";

import { runTraceMechanicalChecks } from "../../../evaluation/trace/lib/mechanical.ts";
import {
  makeBlueprint,
  makeEvents,
  makeMultiStepEvents,
  makeRawTrace,
} from "./trace-fixtures";

type Violation = { reason?: string; sequence?: number; clue_id?: string };
type MechCheck = {
  id: string;
  status: string;
  details: { violations?: Violation[] } | null;
};

function checkById(checks: MechCheck[], id: string): MechCheck {
  const found = checks.find((c) => c.id === id);
  if (!found) throw new Error(`no mechanical check "${id}"`);
  return found;
}

describe("the check list", () => {
  it("is clue_accounting alone: spoilers are gm_spoiler's", () => {
    const checks = runTraceMechanicalChecks({ rawTrace: makeRawTrace() });
    expect(checks.map((check) => check.id)).toEqual(["clue_accounting"]);
  });

  it("refuses a trace whose blueprint is not a clue graph, by name", () => {
    const v2 = { ...makeBlueprint(), clue_graph: undefined };
    expect(() => runTraceMechanicalChecks({ rawTrace: makeRawTrace({ blueprint: { ...v2, id: "the-missing-heartwood" } }) })).toThrow(
      /blueprint the-missing-heartwood is not a clue-graph case/,
    );
  });
});

describe("clue_accounting", () => {
  it("passes a rule-abiding trace", () => {
    const checks = runTraceMechanicalChecks({ rawTrace: makeRawTrace() });
    expect(checkById(checks, "clue_accounting").status).toBe("pass");
  });

  it("does not false-fail a second search in the same place (the cumulative list is not a re-reveal)", () => {
    // Only revealed_clue_id is the per-turn find; the second search's cumulative
    // list still holds the first search's clue.
    const checks = runTraceMechanicalChecks({ rawTrace: makeRawTrace({ events: makeMultiStepEvents() }) });
    expect(checkById(checks, "clue_accounting").status).toBe("pass");
  });

  it("flags a search revealing a clue from another place", () => {
    const events = makeEvents();
    // The living-room search reports the kitchen's jar.
    events[6].payload.revealed_clue_id = "clue_jar";
    const acc = checkById(runTraceMechanicalChecks({ rawTrace: makeRawTrace({ events }) }), "clue_accounting");
    expect(acc.status).toBe("fail");
    expect(acc.details?.violations?.[0]).toMatchObject({ sequence: 7, reason: "clue_not_available", clue_id: "clue_jar" });
  });

  it("flags a clue the case does not hold", () => {
    const events = makeEvents();
    events[3].payload.revealed_clue_ids = ["clue_nowhere"];
    const acc = checkById(runTraceMechanicalChecks({ rawTrace: makeRawTrace({ events }) }), "clue_accounting");
    expect(acc.status).toBe("fail");
    expect(acc.details?.violations?.[0]).toMatchObject({ sequence: 4, reason: "unknown_clue", clue_id: "clue_nowhere" });
  });

  it("flags a re-revealed clue", () => {
    const events = makeEvents();
    // The living-room search reports the already-held kitchen crumbs.
    events[6].payload.revealed_clue_id = "clue_crumbs";
    const acc = checkById(runTraceMechanicalChecks({ rawTrace: makeRawTrace({ events }) }), "clue_accounting");
    expect(acc.status).toBe("fail");
    expect(acc.details?.violations?.some((v) => v.reason === "clue_revealed_again")).toBe(true);
  });

  it("flags an event that cannot be folded", () => {
    const events = makeEvents();
    // A search in the kitchen of a spot the case does not have.
    events[1].payload.clue_graph = { type: "search", spot: "the moon" };
    const acc = checkById(runTraceMechanicalChecks({ rawTrace: makeRawTrace({ events }) }), "clue_accounting");
    expect(acc.status).toBe("fail");
    expect(acc.details?.violations?.[0]).toMatchObject({ sequence: 2 });
  });
});
