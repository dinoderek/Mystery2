// The one condition language (`docs/clue-graph.md`): its shapes, named
// inferences through reach, routes, the validator and talk state, and the
// clue-graph/3 migration.
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  conditionLeaves,
  conditionMet,
  conditionNeeds,
  conditionWords,
  gateOpens,
  reachClues,
} from "../../../packages/shared/src/clue-graph-reach.ts";
import { cheapestRoute } from "../../../packages/shared/src/clue-graph-route.ts";
import {
  ClueGraphCaseSchema,
  ClueGraphConditionSchema,
  type ClueGraphCase,
  type ClueGraphCondition,
} from "../../../packages/shared/src/clue-graph-schema.ts";
import { culpritRoutes } from "../../../packages/shared/src/clue-graph-story.ts";
import { validateClueGraph } from "../../../packages/shared/src/clue-graph-validator.ts";
import { chainOf, replay, ridersOf, visibleSpots, type ClueGraphEvent } from "../../../packages/game-engine/src/clue-graph/play.ts";
import { currentLeads } from "../../../packages/game-engine/src/clue-graph/leads.ts";
import { talkState } from "../../../packages/game-engine/src/clue-graph/talk-state.ts";
import { playerView } from "../../../evaluation/blueprint/player-view.ts";
import { migrateBreakEntry, migrateCase, migrateGame } from "../../../scripts/migrate-clue-graph-4.mjs";

const CASES = path.join("blueprints", "clue-graph");
const GREENHOUSE = path.join(CASES, "greenhouse-prizewinner.json");
const committed = validateClueGraph(JSON.parse(fs.readFileSync(GREENHOUSE, "utf8")));

function greenhouse(): ClueGraphCase {
  return structuredClone(committed);
}

function issues(value: unknown): string[] {
  try {
    validateClueGraph(value);
    return [];
  } catch (error) {
    if (!(error instanceof z.ZodError)) throw error;
    return error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`);
  }
}

/** Mia's alibi as a named inference: the cake tent at ten to nine, and the crash at ten to nine. */
const MIA_AT_THE_CAKE_TENT = {
  text: "Mia was at the cake tent when Bertha was smashed.",
  rule: { all: ["clue_dobbs_crash_time", "clue_thorne_mia_cake"] },
};

/** The clue-graph/3 form of a case: `after` lists meaning all of them. */
function asFormat3(graph: ClueGraphCase): unknown {
  const old = structuredClone(graph) as unknown as Record<string, unknown> & ClueGraphCase;
  (old as { format: string }).format = "clue-graph/3";
  for (const clue of Object.values(old.clues)) {
    if (clue.kind === "evidence" || clue.reached.by !== "gated") continue;
    const { after } = clue.reached.gate;
    if (after !== undefined && typeof after === "object" && !Array.isArray(after) && "all" in after)
      (clue.reached.gate as { after: unknown }).after = after.all;
  }
  return old;
}

describe("a condition", () => {
  it.each<[string, ClueGraphCondition]>([
    ["an id", "a"],
    ["a list", ["a", "b"]],
    ["an any-of", { any: ["a", "b"] }],
    ["an all-of", { all: ["a", "b"] }],
    ["nested shapes", { all: ["a", ["b", { any: ["c", { all: ["d", "e"] }] }]] }],
  ])("parses %s", (_name, condition) => {
    expect(ClueGraphConditionSchema.parse(condition)).toEqual(condition);
  });

  it.each([[[]], [{ all: [] }], [{ any: ["a"], all: ["b"] }], [{ some: ["a"] }], [""]])("rejects %j", (condition) => {
    expect(ClueGraphConditionSchema.safeParse(condition).success).toBe(false);
  });

  it("names the shapes it takes when one is malformed", () => {
    const graph = greenhouse() as unknown as { clues: Record<string, { reached: { gate: Record<string, unknown> } }> };
    graph.clues.toby_confession.reached.gate.after = { some: ["toby_not_mia"] };
    expect(issues(graph)).toContain(
      'clues.toby_confession.reached.gate.after: A condition is an ID, a list of conditions (any of them), {"any": [...]} or {"all": [...]}',
    );
  });

  it("reads a list as any of its parts, and nests", () => {
    const held = new Set(["b", "d"]);
    const holds = (id: string) => held.has(id);
    const graph = greenhouse();
    expect(conditionMet(graph, ["a", "b"], holds)).toBe(true);
    expect(conditionMet(graph, { all: ["a", "b"] }, holds)).toBe(false);
    expect(conditionMet(graph, { all: ["b", ["a", "d"]] }, holds)).toBe(true);
    expect(conditionWords(graph, { all: ["b", ["a", "d"]] })).toBe("b and (a or d)");
    expect(conditionWords(graph, ["a", "b", "d"], holds)).toBe("b or d");
  });

  it("opens a gate whose after is a list once any of it is out", () => {
    const graph = greenhouse();
    const gate = { after: ["toby_drops_burglar", "toby_not_mia"] };
    expect(gateOpens(graph, gate, (id) => id === "toby_not_mia")).toBe("asked once toby_drops_burglar or toby_not_mia are out");
    expect(gateOpens(graph, { after: { all: gate.after } }, (id) => id === "toby_not_mia")).toBeNull();
  });
});

describe("the case format", () => {
  it("rejects a clue-graph/3 case by name, saying how to migrate it", () => {
    expect(issues({ ...greenhouse(), format: "clue-graph/3" })).toContain(
      'format: Format "clue-graph/3" is not read: a case file is "clue-graph/4", where a list of clues means any of them; `node scripts/migrate-clue-graph-4.mjs <file>` rewrites one',
    );
  });

  it("takes a condition in a gate's after and use, a rule, a hidden spot and a seen tell", () => {
    const graph = greenhouse();
    graph.conclusions.mia_at_the_cake_tent = MIA_AT_THE_CAKE_TENT;
    graph.clues.toby_not_mia = { ...graph.clues.toby_not_mia, reached: { by: "gated", gate: { after: "toby_blames_mia", use: ["mia_at_the_cake_tent", "clue_mia_thorne_barbecue"] } } } as ClueGraphCase["clues"][string];
    graph.locations.greenhouse.spots[2].revealed_by = { all: ["clue_hale_toby_upset", ["hale_toby_fine"]] };
    graph.clues.react_toby_pocket = { ...graph.clues.react_toby_pocket, reached: { by: "seen", with: { all: ["toby_no_key", "toby_alibi"] } } } as ClueGraphCase["clues"][string];
    expect(issues(graph)).toEqual([]);
    expect(ClueGraphCaseSchema.parse(graph).format).toBe("clue-graph/4");
  });
});

describe("a named inference", () => {
  /** The greenhouse with Toby's retraction of blaming Mia opened by Mia's alibi as a named inference. */
  function withInference(): ClueGraphCase {
    const graph = greenhouse();
    graph.conclusions.mia_at_the_cake_tent = MIA_AT_THE_CAKE_TENT;
    const clue = graph.clues.toby_not_mia;
    if (clue.kind !== "statement" || clue.reached.by !== "gated") throw new Error("toby_not_mia is gated");
    clue.reached.gate.use = ["mia_at_the_cake_tent", "clue_welly_prints"];
    return graph;
  }

  it("is reached once its clues are held, and routes run through it", () => {
    const graph = withInference();
    expect(issues(graph)).toEqual([]);
    expect(reachClues(graph).find((entry) => entry.id === "toby_not_mia")?.by).toMatch(/^show /);
    // Without the welly prints, only the inference opens it: the cake tent and the crash time, both.
    const alone = withInference();
    const gate = alone.clues.toby_not_mia;
    if (gate.kind !== "statement" || gate.reached.by !== "gated") throw new Error("toby_not_mia is gated");
    gate.reached.gate.use = "mia_at_the_cake_tent";
    expect(gateOpens(alone, gate.reached.gate, (id) => ["toby_blames_mia", "clue_thorne_mia_cake"].includes(id))).toBeNull();
    expect(gateOpens(alone, gate.reached.gate, (id) => ["toby_blames_mia", "clue_thorne_mia_cake", "clue_dobbs_crash_time"].includes(id))).toBe(
      "show mia_at_the_cake_tent",
    );
    expect(cheapestRoute(alone, "toby_not_mia")).not.toBeNull();
    expect(cheapestRoute(alone, "toby_not_mia", new Set(["clue_dobbs_crash_time"]))).toBeNull();
  });

  it("goes to the narrator as its text, with its clues", () => {
    const graph = withInference();
    const play = replay(graph, [
      { type: "move", location: "potting_shed" },
      { type: "talk", character: "toby" },
    ] as ClueGraphEvent[]);
    const secret = talkState(graph, play, "toby").secrets.find((entry) => entry.id === "toby_not_mia");
    expect(secret?.plainly_opens_on.show).toEqual({
      match: "any",
      clues: [
        {
          inference: MIA_AT_THE_CAKE_TENT.text,
          from: {
            match: "all",
            clues: [
              { id: "clue_dobbs_crash_time", text: graph.clues.clue_dobbs_crash_time.fact, held: false },
              { id: "clue_thorne_mia_cake", text: graph.clues.clue_thorne_mia_cake.fact, held: false },
            ],
          },
        },
        { id: "clue_welly_prints", text: graph.clues.clue_welly_prints.fact, held: false },
      ],
    });
  });

  it("gives the blueprint judges' player view the clues it rests on", () => {
    const graph = withInference();
    const step = playerView(graph).steps.find((entry) => entry.clue_id === "toby_not_mia");
    expect(step?.leads.map((lead) => `${lead.role} ${lead.id}`)).toEqual(
      expect.arrayContaining(["after toby_blames_mia", "show clue_dobbs_crash_time", "show clue_thorne_mia_cake"]),
    );
  });

  it("may stand for the character's own earlier clues in an after, and brings them out", () => {
    const graph = greenhouse();
    graph.conclusions.toby_backs_down = {
      text: "Toby has dropped both stories he told.",
      rule: { all: ["toby_drops_burglar", "toby_not_mia"] },
    };
    const confession = graph.clues.toby_confession;
    if (confession.kind !== "statement" || confession.reached.by !== "gated") throw new Error("toby_confession is gated");
    confession.reached.gate.after = "toby_backs_down";
    expect(issues(graph)).toEqual([]);
    expect(culpritRoutes(graph).map((route) => route.turns)).toEqual(culpritRoutes(committed).map((route) => route.turns));
    const play = replay(graph, [{ type: "move", location: "potting_shed" }, { type: "talk", character: "toby" }] as ClueGraphEvent[]);
    expect(chainOf(graph, play, "toby_confession")).toEqual(["toby_drops_burglar", "toby_blames_mia", "toby_not_mia", "toby_confession"]);
  });

  it("in an after or a seen tell, rests only on the character's own clues", () => {
    const graph = greenhouse();
    graph.conclusions.mia_at_the_cake_tent = MIA_AT_THE_CAKE_TENT;
    const confession = graph.clues.toby_confession;
    if (confession.kind !== "statement" || confession.reached.by !== "gated") throw new Error("toby_confession is gated");
    confession.reached.gate.after = { all: ["toby_drops_burglar", "mia_at_the_cake_tent"] };
    graph.clues.react_toby_pocket = { ...graph.clues.react_toby_pocket, reached: { by: "seen", with: "mia_at_the_cake_tent" } } as ClueGraphCase["clues"][string];
    expect(issues(graph)).toEqual([
      'clues.react_toby_pocket.reached.with: Conclusion "mia_at_the_cake_tent" rests on "clue_dobbs_crash_time", which is not another statement from "toby"',
      'clues.toby_confession.reached.gate.after.all.1: Conclusion "mia_at_the_cake_tent" rests on "clue_dobbs_crash_time", which is not another clue from "toby"',
    ]);
  });

  it("never names the culprit outside a conclusion's rule, even through another conclusion", () => {
    const graph = greenhouse();
    graph.conclusions.toby_did_it = { text: "Toby is the one.", rule: { all: ["culprit_toby", "clue_snapped_bench"] } };
    const notMia = graph.clues.toby_not_mia;
    if (notMia.kind !== "statement" || notMia.reached.by !== "gated") throw new Error("toby_not_mia is gated");
    notMia.reached.gate.use = ["mia_cleared", "culprit_toby"];
    graph.locations.greenhouse.spots[3].revealed_by = "toby_did_it";
    expect(issues(graph)).toEqual(
      expect.arrayContaining([
        'clues.toby_not_mia.reached.gate.use.1: Conclusion "culprit_toby" names the culprit through "culprit_toby"; only a conclusion\'s rule may',
        'locations.greenhouse.spots.3.revealed_by: Conclusion "toby_did_it" names the culprit through "culprit_toby"; only a conclusion\'s rule may',
      ]),
    );
    expect(issues(graph).filter((issue) => issue.startsWith("conclusions."))).toEqual([]);
  });

  it("never names the culprit in an after or a seen tell either", () => {
    const graph = greenhouse();
    graph.conclusions.toby_owned_up = { text: "Toby owned up.", rule: { all: ["toby_drops_burglar", "culprit_toby"] } };
    const confession = graph.clues.toby_confession;
    if (confession.kind !== "statement" || confession.reached.by !== "gated") throw new Error("toby_confession is gated");
    confession.reached.gate.after = { all: ["toby_not_mia", "toby_owned_up"] };
    graph.clues.react_toby_pocket = { ...graph.clues.react_toby_pocket, reached: { by: "seen", with: "toby_owned_up" } } as ClueGraphCase["clues"][string];
    expect(issues(graph)).toEqual(
      expect.arrayContaining([
        'clues.toby_confession.reached.gate.after.all.1: Conclusion "toby_owned_up" names the culprit through "culprit_toby"; only a conclusion\'s rule may',
        'clues.react_toby_pocket.reached.with: Conclusion "toby_owned_up" names the culprit through "culprit_toby"; only a conclusion\'s rule may',
      ]),
    );
  });

  it("is rejected where it needs the clue it opens, naming the field", () => {
    const graph = greenhouse();
    graph.conclusions.pen_and_rota = {
      text: "Ms. Hale's pen wrote the purple ink on the rota.",
      rule: { all: ["clue_rota_purple_ink", "clue_hale_borrowed_pen"] },
    };
    const pen = graph.clues.clue_hale_borrowed_pen;
    if (pen.kind !== "statement" || pen.reached.by !== "gated") throw new Error("clue_hale_borrowed_pen is gated");
    pen.reached.gate.use = { any: ["pen_and_rota"] };
    graph.locations.greenhouse.spots[2].revealed_by = "how";
    expect(issues(graph)).toEqual(
      expect.arrayContaining([
        'clues.clue_hale_borrowed_pen.reached.gate.use: Clue "clue_hale_borrowed_pen" waits on conclusion "pen_and_rota", which needs "clue_hale_borrowed_pen" itself',
        'locations.greenhouse.spots.2.revealed_by: Clue "clue_snapped_bench" waits on conclusion "how", which needs "clue_snapped_bench" itself',
      ]),
    );
    const own = greenhouse();
    own.conclusions.burglar_dropped = { text: "Toby dropped the burglar story.", rule: "toby_drops_burglar" };
    const dropped = own.clues.toby_drops_burglar;
    if (dropped.kind !== "statement" || dropped.reached.by !== "gated") throw new Error("toby_drops_burglar is gated");
    dropped.reached.gate.after = { all: ["toby_blames_thorne", "burglar_dropped"] };
    expect(issues(own)).toContain(
      'clues.toby_drops_burglar.reached.gate.after: Clue "toby_drops_burglar" needs itself first: toby_drops_burglar → toby_drops_burglar',
    );
  });

  it("reads a ring of conclusions in a schema-checked draft as never holding, rather than overflowing", () => {
    const graph = greenhouse();
    graph.conclusions.ring_a = { text: "One.", rule: "ring_b" };
    graph.conclusions.ring_b = { text: "Two.", rule: ["ring_a", "toby_alibi"] };
    expect(conditionMet(graph, "ring_a", () => false)).toBe(false);
    expect(conditionMet(graph, "ring_a", (id) => id === "toby_alibi")).toBe(true);
    expect([...conditionNeeds(graph, "ring_a")]).toEqual([]);
    expect([...conditionLeaves(graph, "ring_a")]).toEqual(["toby_alibi"]);
  });

  it("reports a ring of conclusions an after names, rather than overflowing", () => {
    const graph = greenhouse();
    graph.conclusions.loop_a = { text: "One.", rule: "loop_b" };
    graph.conclusions.loop_b = { text: "Two.", rule: "loop_a" };
    const confession = graph.clues.toby_confession;
    if (confession.kind !== "statement" || confession.reached.by !== "gated") throw new Error("toby_confession is gated");
    confession.reached.gate.after = "loop_a";
    expect(issues(graph)).toEqual(
      expect.arrayContaining(['conclusions.loop_a.rule: Conclusion "loop_a" rests on itself: loop_a → loop_b → loop_a']),
    );
  });
});

describe("a condition in play", () => {
  it("leads back to a character whose confession is only waiting to be asked", () => {
    const graph = greenhouse();
    expect(gateOpens(graph, { line: undefined, after: undefined, use: undefined } as never, () => false)).toBe("asked");
    const play = replay(graph, [
      { type: "move", location: "potting_shed" },
      { type: "talk", character: "toby" },
      { type: "line", character: "toby", asked: ["toby_no_key"], opened: ["toby_drops_burglar", "toby_not_mia"] },
    ] as ClueGraphEvent[]);
    expect(play.held).toEqual(expect.arrayContaining(["toby_no_key", "toby_drops_burglar", "toby_not_mia"]));
    expect(currentLeads(graph, play).map((lead) => lead.key)).toContain("talk:toby");
  });

  it("brings out what a chain needs, planned on what the chain already brings", () => {
    const graph = greenhouse();
    const confession = graph.clues.toby_confession;
    if (confession.kind !== "statement" || confession.reached.by !== "gated") throw new Error("toby_confession is gated");
    confession.reached.gate.after = { all: ["toby_not_mia", ["toby_drops_burglar", "toby_blames_mia"]] };
    const play = replay(graph, [{ type: "move", location: "potting_shed" }, { type: "talk", character: "toby" }] as ClueGraphEvent[]);
    expect(chainOf(graph, play, "toby_confession")).toEqual(["toby_blames_mia", "toby_not_mia", "toby_confession"]);
  });

  it("brings out the any-of part whose chain needs fewest", () => {
    const graph = greenhouse();
    const confession = graph.clues.toby_confession;
    if (confession.kind !== "statement" || confession.reached.by !== "gated") throw new Error("toby_confession is gated");
    confession.reached.gate.after = ["toby_not_mia", "toby_blames_mia"];
    const play = replay(graph, [{ type: "move", location: "potting_shed" }, { type: "talk", character: "toby" }] as ClueGraphEvent[]);
    expect(chainOf(graph, play, "toby_confession")).toEqual(["toby_blames_mia", "toby_confession"]);
  });

  it("names a hidden spot on the entry that completes its condition, with what comes out before it", () => {
    const graph = greenhouse();
    graph.locations.greenhouse.spots[2].revealed_by = { all: ["toby_alibi", "toby_blames_thorne"] };
    const shed = replay(graph, [{ type: "move", location: "potting_shed" }] as ClueGraphEvent[]);
    const named = talkState(graph, shed, "toby").says_first.map((entry) => [entry.id, entry.names_spot?.spot]);
    expect(named).toEqual(expect.arrayContaining([["toby_alibi", undefined], ["toby_blames_thorne", "the toppled bench"]]));
  });

  it("names a hidden spot on a due tell, after that line's first words", () => {
    const graph = greenhouse();
    graph.clues.toby_no_key = { ...graph.clues.toby_no_key, reached: { by: "first_meeting" } } as ClueGraphCase["clues"][string];
    graph.clues.react_toby_sweeping = { ...graph.clues.react_toby_sweeping, reached: { by: "seen", with: { all: ["toby_alibi", "toby_blames_thorne"] } } } as ClueGraphCase["clues"][string];
    graph.locations.greenhouse.spots[2].revealed_by = { all: ["react_toby_sweeping", "toby_no_key"] };
    const met = replay(graph, [{ type: "move", location: "potting_shed" }, { type: "talk", character: "toby" }] as ClueGraphEvent[]);
    const state = talkState(graph, met, "toby");
    expect(state.says_first.map((entry) => entry.id)).toEqual(["toby_no_key"]);
    expect(state.says_first[0].names_spot).toBeUndefined();
    expect(state.shows_now.map((entry) => [entry.id, entry.names_spot?.spot])).toEqual([["react_toby_sweeping", "the toppled bench"]]);
  });

  it("counts a tell its statements bring only together a line after a last-turn greeting", () => {
    const graph = greenhouse();
    graph.clues.react_toby_sweeping = { ...graph.clues.react_toby_sweeping, reached: { by: "seen", with: { all: ["toby_alibi", "toby_blames_thorne"] } } } as ClueGraphCase["clues"][string];
    graph.metadata.time_budget = cheapestRoute(graph, "toby_blames_thorne")!;
    expect(cheapestRoute(graph, "react_toby_trainers")).toBe(graph.metadata.time_budget);
    expect(cheapestRoute(graph, "react_toby_sweeping")).toBeNull();
    graph.metadata.time_budget += 1;
    expect(cheapestRoute(graph, "react_toby_sweeping")).toBe(graph.metadata.time_budget - 1);
  });

  it("shows a hidden spot once its condition holds", () => {
    const graph = greenhouse();
    graph.locations.greenhouse.spots[2].revealed_by = { all: ["hale_found_locked", "toby_alibi"] };
    const hale = replay(graph, [{ type: "talk", character: "hale" }] as ClueGraphEvent[]);
    expect(visibleSpots(graph, hale, "greenhouse")).not.toContain("the toppled bench");
    const both = replay(graph, [
      { type: "talk", character: "hale" },
      { type: "move", location: "potting_shed" },
      { type: "talk", character: "toby" },
    ] as ClueGraphEvent[]);
    expect(visibleSpots(graph, both, "greenhouse")).toContain("the toppled bench");
  });

  it("shows a tell whose statements came out together on the next line, as the narrator is told", () => {
    const graph = greenhouse();
    graph.clues.react_toby_sweeping = { ...graph.clues.react_toby_sweeping, reached: { by: "seen", with: { all: ["toby_alibi", "toby_blames_thorne"] } } } as ClueGraphCase["clues"][string];
    expect(issues(graph)).toEqual([]);
    const before = replay(graph, [{ type: "move", location: "potting_shed" }] as ClueGraphEvent[]);
    const greeting = talkState(graph, before, "toby").says_first;
    expect(greeting.flatMap((entry) => [entry.id, ...entry.with.map((rider) => rider.id)])).not.toContain("react_toby_sweeping");
    const met = replay(graph, [{ type: "move", location: "potting_shed" }, { type: "talk", character: "toby" }] as ClueGraphEvent[]);
    expect(met.held).not.toContain("react_toby_sweeping");
    const due = talkState(graph, met, "toby");
    expect(due.says_first).toEqual([]);
    expect(due.shows_now).toEqual([{ id: "react_toby_sweeping", does: graph.clues.react_toby_sweeping.fact }]);
    const next = replay(graph, [
      { type: "move", location: "potting_shed" },
      { type: "talk", character: "toby" },
      { type: "line", character: "toby" },
    ] as ClueGraphEvent[]);
    expect(next.held).toContain("react_toby_sweeping");
  });

  it("never offers a tell already shown again as a rider", () => {
    const graph = greenhouse();
    graph.clues.react_toby_pocket = { ...graph.clues.react_toby_pocket, reached: { by: "seen", with: ["toby_alibi", "toby_no_key"] } } as ClueGraphCase["clues"][string];
    const met = replay(graph, [{ type: "move", location: "potting_shed" }, { type: "talk", character: "toby" }] as ClueGraphEvent[]);
    expect(met.held).toContain("react_toby_pocket");
    const noKey = talkState(graph, met, "toby").answers_if_asked.find((entry) => entry.id === "toby_no_key");
    expect(noKey?.with.map((rider) => rider.id)).toEqual([]);
  });

  it("brings a tell out with the statement that completes its seen condition", () => {
    const graph = greenhouse();
    graph.clues.react_toby_pocket = { ...graph.clues.react_toby_pocket, reached: { by: "seen", with: { all: ["toby_no_key", "toby_alibi"] } } } as ClueGraphCase["clues"][string];
    expect(ridersOf(graph, "toby_no_key", () => false)).toEqual([]);
    expect(ridersOf(graph, "toby_no_key", (id) => id === "toby_alibi")).toEqual(["react_toby_pocket"]);
    expect(ridersOf(graph, "toby_no_key")).toEqual(["react_toby_pocket"]);
  });
});

describe("the clue-graph/3 migration", () => {
  it("rewrites an after of several clues as all of them, and leaves one clue alone", () => {
    const old = {
      format: "clue-graph/3",
      clues: {
        a: { reached: { by: "gated", gate: { after: ["x", "y"], use: { any: ["z"] } } } },
        b: { reached: { by: "gated", gate: { after: ["x"], use: { all: ["y", "z"] } } } },
        c: { reached: { by: "seen", with: "x" } },
      },
    };
    expect(migrateCase(old)).toEqual({
      format: "clue-graph/4",
      clues: {
        a: { reached: { by: "gated", gate: { after: { all: ["x", "y"] }, use: { any: ["z"] } } } },
        b: { reached: { by: "gated", gate: { after: ["x"], use: { all: ["y", "z"] } } } },
        c: { reached: { by: "seen", with: "x" } },
      },
    });
    expect(old.format).toBe("clue-graph/3");
    expect(() => migrateCase({ format: "clue-graph/4" })).toThrow(/Not a clue-graph\/3 case/);
  });

  it("gives every case its committed form, which validates with the routes it had", () => {
    // Each case's culprit routes in turns, as clue-graph/3 had them before the migration,
    // but the Greenhouse confession: Toby backs down on Mia only with the crash time.
    const before: Record<string, (number | null)[]> = {
      "dragon-crown": [4, 4, 7],
      "greenhouse-prizewinner": [8, 5, 8],
      "midnight-train": [7, 6, 4, 5],
      "missing-blue-rosette": [4, 4, 6],
      "mock-case": [5, 3, 5],
      "the-stopped-clock": [5, 9, 8, 7],
    };
    for (const file of fs.readdirSync(CASES).filter((name) => name.endsWith(".json"))) {
      const graph = validateClueGraph(JSON.parse(fs.readFileSync(path.join(CASES, file), "utf8")));
      expect(migrateCase(asFormat3(graph)), file).toEqual(graph);
      expect(culpritRoutes(graph).map((route) => route.turns), file).toEqual(before[graph.metadata.id]);
    }
  });

  it("carries a break entry and a recorded game over at the same paths", () => {
    const old = asFormat3(greenhouse()) as Record<string, unknown>;
    const entry = {
      id: "x",
      case: "greenhouse-prizewinner",
      changes: [{ at: ["clues", "toby_confession", "reached", "gate"], was: { after: ["toby_drops_burglar", "toby_not_mia"] }, value: { after: ["toby_drops_burglar"] } }],
    };
    expect(migrateBreakEntry(entry, old).changes).toEqual([
      { at: entry.changes[0].at, was: { after: { all: ["toby_drops_burglar", "toby_not_mia"] } }, value: { after: ["toby_drops_burglar"] } },
    ]);
    const game = { blueprint: { schema_version: "clue-graph/3", clue_graph: old }, events: [{ payload: { case_format: "clue-graph/3" } }] };
    expect(migrateGame(game)).toEqual({
      blueprint: { schema_version: "clue-graph/4", clue_graph: greenhouse() },
      events: [{ payload: { case_format: "clue-graph/4" } }],
    });
  });
});
