import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  buildClueGraphWorld,
  cheapestRoute,
  ClueGraphCaseSchema,
  reachClues,
  validateClueGraph,
  type ClueGraphCase,
} from "@my2/shared";
import { reachReason } from "../../../packages/shared/src/clue-graph-reach.ts";
import { routeBound } from "../../../packages/shared/src/clue-graph-route.ts";

const GREENHOUSE = "blueprints/clue-graph/greenhouse-prizewinner.json";
const committed = validateClueGraph(JSON.parse(fs.readFileSync(GREENHOUSE, "utf8")));

function greenhouse(): ClueGraphCase {
  return structuredClone(committed);
}

/** Every issue the validator raises, as `path: message` lines. */
function issues(value: unknown): string[] {
  try {
    validateClueGraph(value);
    return [];
  } catch (error) {
    if (!(error instanceof z.ZodError)) throw error;
    return error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`);
  }
}

/** Sets, or with no value removes, the field at a dotted path, to break a case. */
function set(graph: ClueGraphCase, field: string, ...value: [unknown?]) {
  const keys = field.split(".");
  const parent = keys
    .slice(0, -1)
    .reduce<object>((object, key) => Reflect.get(object, key) as object, graph);
  if (value.length === 0) Reflect.deleteProperty(parent, keys.at(-1)!);
  else Reflect.set(parent, keys.at(-1)!, value[0]);
}

// The order the original Python prototype checker reached the clues of the
// graph the greenhouse case was converted from, kept as the golden, after the
// two clues the opening gives, held from the start. The three clues added since
// (hale_club_wellies, mia_lent_pen, mia_saw_prints) sit where they are reached.
const PROTOTYPE_ORDER = [
  "opening_window_broken", "opening_key_missing",
  "clue_boot_prints", "clue_glass_outside", "clue_welly_prints", "hale_club_wellies", "clue_snapped_bench",
  "clue_key_in_water_butt", "clue_rota_purple_ink", "clue_spare_key_book", "clue_ladder_tape",
  "hale_found_locked", "clue_hale_key_last_seen", "clue_hale_borrowed_pen", "mia_lent_pen", "hale_toby_fine",
  "react_hale_gloves", "clue_hale_toby_upset", "toby_alibi", "react_toby_sweeping",
  "react_toby_trainers", "toby_blames_thorne", "clue_toby_thorne_ladder", "toby_no_key",
  "react_toby_pocket", "clue_toby_mia_splat", "toby_drops_burglar", "toby_blames_mia",
  "mia_alibi", "mia_saw_prints", "react_mia_pen", "clue_mia_thorne_barbecue", "mia_admits_splat",
  "dobbs_rounds", "react_dobbs_slippers", "clue_dobbs_crash_time", "thorne_alibi",
  "clue_thorne_mia_cake", "thorne_never_set_foot", "react_thorne_boot", "clue_thorne_measured",
  "thorne_ladder_thursday", "dobbs_stays_in", "toby_not_mia", "toby_confession",
];

describe("the greenhouse clue graph", () => {
  it("passes the schema and the validator", () => {
    expect(ClueGraphCaseSchema.safeParse(greenhouse()).success).toBe(true);
    expect(issues(greenhouse())).toEqual([]);
  });

  it("reaches every clue in the prototype checker's order", () => {
    expect(reachClues(greenhouse()).map((entry) => entry.id)).toEqual(PROTOTYPE_ORDER);
  });

  it("says how each clue is reached", () => {
    const by = Object.fromEntries(reachClues(greenhouse()).map((entry) => [entry.id, entry.by]));
    expect(by).toMatchObject({
      clue_boot_prints: "plain search",
      clue_glass_outside: "search the broken side window",
      hale_found_locked: "said on first meeting",
      clue_hale_key_last_seen: "asked",
      react_hale_gloves: "seen with hale_toby_fine",
      toby_blames_mia: "show clue_welly_prints or clue_key_in_water_butt",
      toby_confession: "asked once toby_drops_burglar and toby_not_mia are out",
    });
  });

  it("names the culprit with a route of six turns", () => {
    const graph = greenhouse();
    expect(cheapestRoute(graph, graph.conclusions.culprit_toby.rule)).toBe(6);
  });
});

describe("authored clue links", () => {
  it.each([
    ["clue_boot_prints", "confirms", "missing", /must name another clue/],
    ["clue_boot_prints", "confirms", "clue_boot_prints", /must name another clue/],
    ["clue_thorne_mia_cake", "confirms", "mia_alibi", /stated in both directions/],
    ["react_thorne_boot", "contradicts", "clue_boot_prints", /needs at least one false statement/],
    ["clue_boot_prints", "confirms", "thorne_never_set_foot", /needs two true clues or two false statements/],
  ] as const)("rejects %s %s %s at the reference field", (id, field, target, problem) => {
    const graph = greenhouse();
    graph.clues[id][field] = [target];
    const issue = issues(graph).find((message) => message.startsWith(`clues.${id}.${field}.0: `));
    expect(issue).toMatch(problem);
  });

  it("accepts two lies confirming each other", () => {
    const graph = greenhouse();
    graph.clues.toby_alibi.confirms = ["toby_no_key"];
    expect(issues(graph)).toEqual([]);
  });
});

describe("the graph checks", () => {
  it("rejects a clue never reached", () => {
    const graph = greenhouse();
    set(graph, "clues.clue_dobbs_crash_time.reached", { by: "gated", gate: { use: { any: ["clue_mia_thorne_barbecue"] } } });
    set(graph, "clues.clue_mia_thorne_barbecue.reached", { by: "gated", gate: { use: { any: ["clue_dobbs_crash_time"] } } });
    expect(issues(graph)).toContain(
      'clues.clue_dobbs_crash_time: Clue "clue_dobbs_crash_time" is never reached from the opening',
    );
  });

  it("reaches an asked clue with nothing held", () => {
    const graph = greenhouse();
    // Mr. Dobbs's crash time is no longer asked: it waits on a line his slippers hint at.
    for (const id of ["clue_hale_key_last_seen", "toby_no_key", "clue_mia_thorne_barbecue"])
      expect(reachReason(graph, graph.clues[id], () => false), id).toBe("asked");
  });

  it("rejects a worded gate with no tell that hints at it", () => {
    const graph = greenhouse();
    set(graph, "clues.clue_hale_toby_upset.reached.gate.line.hinted_by");
    expect(issues(graph)).toContain(
      'clues.clue_hale_toby_upset.reached.gate.line: Clue "clue_hale_toby_upset" has a worded gate with no tell that hints at it',
    );
  });

  it("rejects a false statement nothing reachable takes back", () => {
    const graph = greenhouse();
    set(graph, "clues.clue_thorne_measured.takes_back");
    expect(issues(graph)).toEqual([
      'clues.thorne_never_set_foot: False statement "thorne_never_set_foot" has no reachable clue that takes it back',
    ]);
  });

  it("rejects a conclusion that cannot be reached", () => {
    const graph = greenhouse();
    // The bench's spot is hidden behind its own clue, so nothing opens it.
    graph.locations.greenhouse.spots[2].revealed_by = "clue_snapped_bench";
    expect(issues(graph)).toEqual([
      'clues.clue_snapped_bench: Clue "clue_snapped_bench" is never reached from the opening',
      'conclusions.how: Conclusion "how" cannot be reached',
    ]);
  });

  it("rejects a suspect with no clearing conclusion", () => {
    const graph = greenhouse();
    delete graph.conclusions.mia_cleared.clears;
    expect(issues(graph)).toEqual([
      'characters.mia: Suspect "mia" has no conclusion that clears them',
    ]);
  });

  it("rejects a culprit with one route to it", () => {
    // Without the crash time, Mia is never cleared: only the confession's route is left.
    const graph = greenhouse();
    graph.conclusions.culprit_toby.rule = { all: ["toby_confession"] };
    expect(issues(graph)).toEqual(
      expect.arrayContaining([
        'conclusions.culprit_toby.rule: Conclusion "culprit_toby" has one route to the culprit; it needs two',
        'conclusions.culprit_toby.rule: Conclusion "culprit_toby" has no route without the confession',
      ]),
    );
  });

  it("rejects a spot, or a plain search, with more than one clue", () => {
    const graph = greenhouse();
    set(graph, "clues.clue_snapped_bench.source.spot", "the smashed pumpkin");
    set(graph, "clues.clue_glass_outside.source.spot");
    expect(issues(graph)).toEqual([
      'locations.greenhouse: The plain search at "greenhouse" holds more than one clue: clue_boot_prints, clue_glass_outside',
      'locations.greenhouse: Spot "the smashed pumpkin" at "greenhouse" holds more than one clue: clue_welly_prints, clue_snapped_bench',
    ]);
  });

  it("rejects a cycle in the needs-first links", () => {
    const graph = greenhouse();
    set(graph, "clues.toby_drops_burglar.reached.gate.after", { all: ["toby_blames_thorne", "toby_confession"] });
    expect(issues(graph)).toEqual(
      expect.arrayContaining([
        'clues.toby_drops_burglar.reached.gate.after: Clue "toby_drops_burglar" needs itself first: toby_drops_burglar → toby_confession → toby_drops_burglar',
        'clues.toby_drops_burglar: Clue "toby_drops_burglar" is never reached from the opening',
      ]),
    );
    set(graph, "clues.toby_drops_burglar.reached.gate.after", ["toby_drops_burglar"]);
    expect(issues(graph)).toContain(
      'clues.toby_drops_burglar.reached.gate.after: Clue "toby_drops_burglar" needs itself first: toby_drops_burglar → toby_drops_burglar',
    );
  });

  it("opens a hidden spot once its pointer is held", () => {
    const graph = greenhouse();
    graph.locations.greenhouse.spots[2].revealed_by = "clue_hale_toby_upset";
    expect(issues(graph)).toEqual([]);
    const order = reachClues(graph).map((entry) => entry.id);
    expect(order.indexOf("clue_snapped_bench")).toBeGreaterThan(order.indexOf("clue_hale_toby_upset"));
  });

  it("accepts an all-of gate, a tell seen on a subject and a physical gate", () => {
    const graph = greenhouse();
    set(graph, "clues.toby_blames_mia.reached.gate", {
      use: { all: ["clue_welly_prints", "clue_key_in_water_butt"] },
      physical: true,
    });
    set(graph, "clues.react_dobbs_slippers.reached", { by: "seen", subject: "the noise last night" });
    expect(issues(graph)).toEqual([]);
    const by = Object.fromEntries(reachClues(graph).map((entry) => [entry.id, entry.by]));
    expect(by.toby_blames_mia).toBe("show clue_welly_prints and clue_key_in_water_butt");
    expect(by.react_dobbs_slippers).toBe("seen when the noise last night comes up");
  });

  it("reports a missing reference instead of checking the graph", () => {
    const graph = greenhouse();
    graph.characters.mia.location = "fair";
    set(graph, "clues.clue_ladder_tape.source.spot", "the roof");
    set(graph, "clues.react_mia_pen.reached.with", "clue_spare_key_book");
    set(graph, "clues.clue_hale_toby_upset.reached.gate.line.hinted_by", "hale_toby_fine");
    set(graph, "clues.toby_not_mia.reached.gate.use", { any: ["ghost"] });
    set(graph, "clues.toby_not_mia.reached.gate.after", ["mia_alibi"]);
    set(graph, "clues.toby_confession.takes_back", ["toby_alibi", "clue_toby_thorne_ladder"]);
    graph.locations.workshop.spots[0].revealed_by = "missing";
    graph.locations.workshop.spots[1].name = graph.locations.workshop.spots[0].name;
    graph.opening.location = "moon";
    graph.conclusions.how.rule = { any: ["clue_snapped_bench", { all: ["unknown"] }] };
    graph.conclusions.motive.clears = "nobody";
    expect(issues(graph)).toEqual([
      'opening.location: Reference "moon" must name a location',
      'characters.mia.location: Reference "fair" must name a location',
      'locations.workshop.spots.0.revealed_by: Reference "missing" must name another clue',
      'locations.workshop.spots.1.name: Spot "the window over the garden" is listed twice',
      'clues.clue_ladder_tape.source.spot: Spot "the roof" must be one of "thorne_garden"\'s spots',
      'clues.clue_hale_toby_upset.reached.gate.line.hinted_by: Reference "hale_toby_fine" must name another tell from "hale"',
      'clues.toby_not_mia.reached.gate.after.0: Reference "mia_alibi" must name another clue from "toby"',
      'clues.toby_not_mia.reached.gate.use.any.0: Reference "ghost" must name another clue',
      'clues.toby_confession.takes_back.1: Reference "clue_toby_thorne_ladder" must name another false statement from "toby"',
      'clues.react_mia_pen.reached.with: Reference "clue_spare_key_book" must name another statement from "mia"',
      'conclusions.motive: Reference "nobody" must name a character',
      'conclusions.how.rule.any.1.all.0: Reference "unknown" must name a clue or conclusion',
    ]);
  });

  it("holds the culprit and the conclusions that name people to their roles", () => {
    const twoCulprits = greenhouse();
    twoCulprits.characters.mia.role = "culprit";
    expect(issues(twoCulprits)).toEqual([
      "characters: Exactly one character is the culprit, not 2",
      'conclusions.mia_cleared.clears: Conclusion "mia_cleared" must clear a suspect',
    ]);
    const wrongName = greenhouse();
    wrongName.conclusions.how.culprit = "mia";
    expect(issues(wrongName)).toEqual([
      "conclusions: Exactly one conclusion names the culprit, not 2",
      'conclusions.how.culprit: Conclusion "how" must name the culprit',
    ]);
  });

  it("rejects a conclusion sharing an ID with a clue, and a hint from someone else", () => {
    const graph = greenhouse();
    graph.conclusions.clue_snapped_bench = { text: "Shadowed.", rule: "clue_welly_prints" };
    set(graph, "clues.clue_hale_toby_upset.reached.gate.line.hinted_by", "react_toby_trainers");
    expect(issues(graph)).toEqual([
      'clues.clue_hale_toby_upset.reached.gate.line.hinted_by: Reference "react_toby_trainers" must name another tell from "hale"',
      'conclusions.clue_snapped_bench: Conclusion "clue_snapped_bench" shares its ID with a clue',
    ]);
  });

  it("never takes an inherited name for a reference", () => {
    const graph = greenhouse();
    graph.opening.location = "constructor";
    set(graph, "clues.clue_ladder_tape.source.location", "toString");
    graph.conclusions.how.rule = "toString";
    graph.conclusions.thorne_cleared.clears = "valueOf";
    set(graph, "clues.toby_not_mia.reached.gate.use", { any: ["hasOwnProperty"] });
    expect(issues(graph)).toEqual([
      'opening.location: Reference "constructor" must name a location',
      'clues.clue_ladder_tape.source.location: Reference "toString" must name a location',
      'clues.toby_not_mia.reached.gate.use.any.0: Reference "hasOwnProperty" must name another clue',
      'conclusions.thorne_cleared: Reference "valueOf" must name a character',
      'conclusions.how.rule: Reference "toString" must name a clue or conclusion',
    ]);
  });

  it("rejects taking back a statement only reached after it", () => {
    const graph = greenhouse();
    set(graph, "clues.toby_no_key.reached", { by: "gated", gate: { after: ["toby_confession"] } });
    expect(issues(graph)).toEqual([
      'clues.toby_confession.takes_back: Clue "toby_confession" takes back "toby_no_key", which is only reached after it',
    ]);
  });

  it("stops at a spot listed twice", () => {
    const graph = greenhouse();
    graph.locations.greenhouse.spots[3].name = "the smashed pumpkin";
    expect(issues(graph)).toEqual([
      'locations.greenhouse.spots.3.name: Spot "the smashed pumpkin" is listed twice',
      'clues.clue_key_in_water_butt.source.spot: Spot "the water butt by the door" must be one of "greenhouse"\'s spots',
    ]);
  });

  it("rejects a conclusion that rests on itself", () => {
    const graph = greenhouse();
    graph.conclusions.nobody_broke_in.rule = { all: ["clue_glass_outside", "prints_explained"] };
    expect(issues(graph)).toEqual([
      'conclusions.nobody_broke_in.rule: Conclusion "nobody_broke_in" rests on itself: nobody_broke_in → prints_explained → nobody_broke_in',
      'conclusions.prints_explained.rule: Conclusion "prints_explained" rests on itself: prints_explained → nobody_broke_in → prints_explained',
    ]);
  });
});

describe("the culprit route", () => {
  it("counts a move and a talk as a turn each, with every first word in the greeting", () => {
    // Another tell can join Toby’s first words on the talk turn.
    const graph = greenhouse();
    expect(cheapestRoute(graph, "clue_dobbs_crash_time")).toBe(2);
    expect(cheapestRoute(graph, "react_dobbs_slippers")).toBe(2);
    set(graph, "clues.react_toby_trainers.reached", { by: "first_meeting" });
    expect(cheapestRoute(graph, "toby_blames_thorne")).toBe(2);
    expect(cheapestRoute(graph, "clue_toby_thorne_ladder")).toBe(2);
  });

  it("starts from what the opening gives, and needs no turn for it", () => {
    const graph = greenhouse();
    set(graph, "clues.clue_glass_outside.reached", { by: "opening" });
    set(graph, "clues.clue_glass_outside.source", { location: "potting_shed" });
    expect(issues(graph)).toEqual([]);
    expect(cheapestRoute(graph, "clue_glass_outside")).toBe(0);
    expect(reachReason(graph, graph.clues.clue_glass_outside, () => false)).toBe("given in the opening");
    set(graph, "clues.clue_glass_outside.source", { location: "greenhouse", spot: "the smashed pumpkin" });
    expect(issues(graph)).toContain('clues.clue_glass_outside.source.spot: Evidence given in the opening sits in no spot');
  });

  it("is bounded by the talks and searches there are, times the places", () => {
    const graph = greenhouse();
    // A talk or search for each of the 43 clues the opening does not give, over four places.
    expect(routeBound(graph)).toBe(172);
    expect(cheapestRoute(graph, "clue_dobbs_crash_time", new Set(), 1)).toBeNull();
    expect(cheapestRoute(graph, "clue_dobbs_crash_time", new Set(), 2)).toBe(2);
    // Held out of every route, the crash time is found by none, without deepening to the bound.
    expect(cheapestRoute(graph, "clue_dobbs_crash_time", new Set(["clue_dobbs_crash_time"]))).toBeNull();
  });

  it("finds a route that goes back to the same character, however long", () => {
    // One character, asked twice, each time after a search in the other place:
    // move, search, move, talk, move, search, move, talk.
    const graph = {
      format: "clue-graph/5",
      metadata: { id: "x", title: "X" },
      opening: { location: "a", facts: ["Something happened."] },
      truth: { timeline: ["It happened."], motive: "None." },
      common_knowledge: ["Everyone knows."],
      locations: {
        a: { name: "A", facts: ["A."], spots: [] },
        b: { name: "B", facts: ["B."], spots: [{ name: "plain" }, { name: "hidden", revealed_by: "s2" }] },
      },
      characters: { x: { name: "X", location: "a" } },
      clues: {
        e1: { kind: "evidence", fact: "E1.", source: { location: "b", spot: "plain" } },
        e2: { kind: "evidence", fact: "E2.", source: { location: "b", spot: "hidden" } },
        s2: { kind: "statement", fact: "S2.", truth: true, source: { character: "x" }, reached: { by: "gated", gate: { use: "e1" } } },
        s3: { kind: "statement", fact: "S3.", truth: true, source: { character: "x" }, reached: { by: "gated", gate: { use: "e2" } } },
      },
      conclusions: {},
    } as unknown as ClueGraphCase;
    expect(routeBound(graph)).toBe(8);
    expect(cheapestRoute(graph, "s3")).toBe(8);
  });

  it("stays quick on a case with every spot stocked", () => {
    // Fills every empty spot and plain search with a clue nothing needs.
    const graph = greenhouse();
    const taken = new Set(
      Object.values(graph.clues).flatMap((entry) =>
        entry.kind === "evidence" ? [`${entry.source.location}|${entry.source.spot ?? ""}`] : [],
      ),
    );
    for (const [location, place] of Object.entries(graph.locations))
      for (const spot of [undefined, ...place.spots.map((entry) => entry.name)])
        if (!taken.has(`${location}|${spot ?? ""}`))
          graph.clues[`filler_${location}_${spot ?? "plain"}`] = {
            kind: "evidence",
            fact: "Nothing much.",
            source: spot === undefined ? { location } : { location, spot },
            colour: true,
          };
    const story = { all: ["toby_confession", "thorne_cleared", "motive", "how"] };
    expect(cheapestRoute(graph, story, new Set(), 9)).toBeNull();
    expect(cheapestRoute(graph, { all: Object.keys(graph.clues) })).toBe(26);
  });

  it("keeps its bound sound past the alternatives it tracks", () => {
    const graph = greenhouse();
    // The opening's clues are held from the start, so they are left out.
    const found = Object.keys(graph.clues).filter((id) => graph.clues[id].reached?.by !== "opening");
    expect(cheapestRoute(graph, { any: found.reverse() })).toBe(1);
    const pairs = ["clue_welly_prints", "clue_rota_purple_ink", "clue_spare_key_book", "clue_ladder_tape"].map(
      (far) => ({ any: [far, "clue_boot_prints", "clue_glass_outside"] }),
    );
    expect(cheapestRoute(graph, { all: [...pairs, ...pairs.map((pair) => ({ any: pair.any.slice(1) }))] })).toBe(1);
  });

  it("still counts a statement once it is taken back", () => {
    const graph = greenhouse();
    expect(cheapestRoute(graph, "thorne_never_set_foot")).toBe(2);
    expect(cheapestRoute(graph, { all: ["thorne_never_set_foot", "clue_thorne_measured"] })).toBe(3);
  });

  it("finds a route a conversation could pass by taking a clue back", () => {
    const graph = greenhouse();
    set(graph, "clues.clue_thorne_measured.reached.gate.use.any", ["clue_toby_thorne_ladder"]);
    set(graph, "clues.thorne_ladder_thursday.reached.gate.use.any", ["react_toby_trainers"]);
    expect(cheapestRoute(graph, { all: ["thorne_never_set_foot", "thorne_ladder_thursday"] })).toBe(4);
  });

});

describe("the clue graph schema", () => {
  it.each([
    ["an agenda", (graph: ClueGraphCase) => set(graph, "characters.toby.agendas", [{ type: "self_protect" }]), "characters.toby"],
    ["V2 tells", (graph: ClueGraphCase) => set(graph, "characters.toby.tells", [{ trigger: "key", behavior: "fidgets" }]), "characters.toby"],
    ["a part", (graph: ClueGraphCase) => set(graph, "clues.toby_drops_burglar.reached.gate.parts", [{ clue_ids: ["clue_glass_outside"] }]), "clues.toby_drops_burglar.reached.gate"],
    ["a conditional reveal", (graph: ClueGraphCase) => set(graph, "clues.toby_confession.reached", { by: "conditional_reveal", unlock: "toby_not_mia" }), "clues.toby_confession.reached.by"],
    ["an unknown field", (graph: ClueGraphCase) => set(graph, "leads", []), ""],
  ])("rejects %s", (_name, breakIt, at) => {
    const graph = greenhouse();
    breakIt(graph);
    const result = ClueGraphCaseSchema.safeParse(graph);
    expect(result.success).toBe(false);
    expect(result.error!.issues.map((issue) => issue.path.join("."))).toContain(at);
  });

  it.each([
    ["a false statement without why", (graph: ClueGraphCase) => set(graph, "clues.toby_alibi.why"), "clues.toby_alibi.why", "A false statement says why it is false"],
    ["a true statement with why", (graph: ClueGraphCase) => set(graph, "clues.mia_alibi.why", "Because."), "clues.mia_alibi.why", "Only a false statement carries why"],
    ["an ungated statement taking back", (graph: ClueGraphCase) => set(graph, "clues.dobbs_rounds.takes_back", ["toby_alibi"]), "clues.dobbs_rounds.takes_back", "Only a gated statement takes back earlier statements"],
    ["a seen tell naming both", (graph: ClueGraphCase) => set(graph, "clues.react_mia_pen.reached.subject", "shifts"), "clues.react_mia_pen.reached", "A seen tell names its statements (with) or one subject"],
    ["an empty gate", (graph: ClueGraphCase) => set(graph, "clues.toby_confession.reached.gate", {}), "clues.toby_confession.reached.gate", "A gate needs after, use or line"],
    ["a character without an account", (graph: ClueGraphCase) => set(graph, "characters.dobbs.account"), "characters.dobbs.account", "Required"],
    ["a character without wants", (graph: ClueGraphCase) => set(graph, "characters.dobbs.wants"), "characters.dobbs.wants", "Required"],
    ["a case without common knowledge", (graph: ClueGraphCase) => set(graph, "common_knowledge"), "common_knowledge", "Required"],
    ["knows", (graph: ClueGraphCase) => set(graph, "characters.dobbs.knows", [{ fact: "Mr. Dobbs keeps bees." }]), "characters.dobbs.knows", "Removed in clue-graph/3: their day is the account, and what everyone knows is common_knowledge"],
    ["does_not_know", (graph: ClueGraphCase) => set(graph, "characters.dobbs.does_not_know", ["Who did it."]), "characters.dobbs.does_not_know", "Removed in clue-graph/3: their day is the account"],
    ["demeanor", (graph: ClueGraphCase) => set(graph, "characters.dobbs.demeanor", { open: "Kind." }), "characters.dobbs.demeanor", "Removed in clue-graph/3: personality and wants direct the narrator"],
    ["an asked clue's about", (graph: ClueGraphCase) => set(graph, "clues.toby_no_key.reached.about", "the key"), "clues.toby_no_key.reached.about", "Removed in clue-graph/3: an asked clue is told when the talk reaches its fact"],
    ["an asked clue's prompted_by", (graph: ClueGraphCase) => set(graph, "clues.toby_no_key.reached.prompted_by", ["opening"]), "clues.toby_no_key.reached.prompted_by", "Removed in clue-graph/3: an asked clue needs nothing held"],
    ["a conclusion clearing and naming", (graph: ClueGraphCase) => set(graph, "conclusions.mia_cleared.culprit", "toby"), "conclusions.mia_cleared", "A conclusion clears, names the culprit or resolves, at most one"],
    ["an empty map", (graph: ClueGraphCase) => set(graph, "conclusions", {}), "conclusions", "Must not be empty"],
    ["a duplicate reference", (graph: ClueGraphCase) => set(graph, "clues.toby_confession.reached.gate.after", ["toby_not_mia", "toby_not_mia"]), "clues.toby_confession.reached.gate.after.1", 'Duplicate reference "toby_not_mia"'],
  ])("rejects %s", (_name, breakIt, at, message) => {
    const graph = greenhouse();
    breakIt(graph);
    const result = ClueGraphCaseSchema.safeParse(graph);
    expect(result.error?.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`)).toContain(`${at}: ${message}`);
  });
});

describe("the clue-graph/5 case file", () => {
  const artwork = {
    visual_direction: {
      art_style: "soft watercolour",
      color_palette: "leaf green, pumpkin orange, cream",
      mood: "cosy, with a hint of suspense",
      lighting: "early morning sun through glass",
    },
    cover: { facts: ["Big Bertha lies smashed in the greenhouse."], locations: ["greenhouse"], characters: ["toby", "hale"] },
  };

  it.each(["clue-graph/1", "clue-graph/2", "clue-graph/3"])("rejects a %s file, naming the format", (format) => {
    const old = { ...greenhouse(), format };
    expect(issues(old)).toContain(`format: Format "${format}" is not read: a case file is "clue-graph/5"`);
  });

  it("rejects a clue-graph/4 file, naming the script that migrates it", () => {
    expect(issues({ ...greenhouse(), format: "clue-graph/4" })).toContain(
      'format: Format "clue-graph/4" is not read: a case file is "clue-graph/5", which has no turn budget; `node scripts/migrate-clue-graph-5.mjs <file>` rewrites one',
    );
  });

  it("rejects a turn budget, saying there is none", () => {
    const graph = greenhouse();
    set(graph, "metadata.time_budget", 12);
    expect(issues(graph)).toEqual([
      "metadata.time_budget: Removed in clue-graph/5: there is no turn budget; a route search is bounded by the graph",
    ]);
  });

  /**
   * Each field clue-graph/5 adds: set on the greenhouse, an authored case,
   * which carries them all; and taken off it, which only a saved game's
   * snapshot may be.
   */
  const ADDED: Record<string, { add: (graph: ClueGraphCase) => void; strip: (graph: ClueGraphCase) => void }> = {
    "an opening clue": {
      add: (graph) => {
        set(graph, "clues.clue_glass_outside.reached", { by: "opening" });
        set(graph, "clues.clue_glass_outside.source", { location: "potting_shed" });
      },
      strip: (graph) => {
        for (const [id, clue] of Object.entries(graph.clues)) if (clue.reached?.by === "opening") delete graph.clues[id];
      },
    },
    "timeline events, a deed and a concealed deed": {
      add: (graph) => graph.truth.timeline.push({ id: "hose", fact: "Toby tripped on the hose in the dark.", deed: true, concealed: true }),
      strip: (graph) => {
        graph.truth.timeline = graph.truth.timeline.map((entry) => (typeof entry === "string" ? entry : entry.fact));
        for (const id of Object.keys(graph.clues)) set(graph, `clues.${id}.event`);
      },
    },
    "a decisive clue and conclusion": {
      add: (graph) => set(graph, "clues.clue_dobbs_crash_time.decisive", true),
      strip: (graph) => {
        for (const id of Object.keys(graph.clues)) set(graph, `clues.${id}.decisive`);
        for (const id of Object.keys(graph.conclusions)) set(graph, `conclusions.${id}.decisive`);
      },
    },
    "a character's views and what they know about": {
      add: (graph) => {
        set(graph, "characters.toby.views", { mia: "Mia always wins, and he is sick of it." });
        set(graph, "characters.toby.about", ["The greenhouse key hangs by the potting shed door."]);
      },
      strip: (graph) => {
        for (const id of Object.keys(graph.characters)) {
          set(graph, `characters.${id}.views`);
          set(graph, `characters.${id}.about`);
        }
      },
    },
    // The greenhouse measures easy.
    "a difficulty": { add: (graph) => set(graph, "metadata.difficulty", "easy"), strip: (graph) => set(graph, "metadata.difficulty") },
  };

  it.each(Object.keys(ADDED))("accepts a case with %s, and a snapshot without", (name) => {
    expect(issues(greenhouse())).toEqual([]);
    const graph = greenhouse();
    ADDED[name].add(graph);
    expect(issues(graph)).toEqual([]);
    const snapshot = greenhouse();
    ADDED[name].strip(snapshot);
    expect(issues(snapshot)).not.toEqual([]);
    expect(() => validateClueGraph(snapshot, { story: false })).not.toThrow();
  });

  it("rejects an added field that names what is not there", () => {
    const graph = greenhouse();
    ADDED["timeline events, a deed and a concealed deed"].add(graph);
    set(graph, "clues.clue_boot_prints.event", "nothing");
    (graph.truth.timeline as unknown[]).push({ id: "hose", fact: "Again." }, { id: "plain", fact: "Plain.", concealed: true });
    set(graph, "characters.toby.views", { toby: "Himself.", ghost: "Nobody." });
    set(graph, "metadata.difficulty", "fiendish");
    expect(issues(graph)).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^truth\.timeline\.12.*Only a deed event is concealed/),
        expect.stringMatching(/^metadata\.difficulty: /),
      ]),
    );
    const references = greenhouse();
    ADDED["timeline events, a deed and a concealed deed"].add(references);
    set(references, "clues.clue_boot_prints.event", "nothing");
    references.truth.timeline.push({ id: "hose", fact: "Again." });
    set(references, "characters.toby.views", { toby: "Himself.", ghost: "Nobody." });
    expect(issues(references)).toEqual([
      'truth.timeline.11.id: Timeline event "hose" is listed twice',
      'clues.clue_boot_prints.event: Reference "nothing" must name a timeline event',
      'characters.toby.views.toby: Reference "toby" must name another character',
      'characters.toby.views.ghost: Reference "ghost" must name another character',
    ]);
  });

  it("rejects the clue-graph/1 fields", () => {
    const graph = greenhouse();
    set(graph, "clues.clue_boot_prints.text", "Huge boot prints.");
    set(graph, "locations.workshop.description", "A workshop.");
    const paths = ClueGraphCaseSchema.safeParse(graph).error!.issues.map((issue) => issue.path.join("."));
    expect(paths).toEqual(expect.arrayContaining(["clues.clue_boot_prints", "locations.workshop"]));
  });

  it("parses a case with accounts, wants, common knowledge, appearance, motive and both artwork fields", () => {
    const graph = { ...greenhouse(), ...artwork };
    expect(issues(graph)).toEqual([]);
    const parsed = validateClueGraph(graph);
    expect(parsed.characters.toby.account.length).toBeGreaterThan(0);
    expect(parsed.characters.toby.wants).toEqual(committed.characters.toby.wants);
    expect(parsed.common_knowledge).toEqual(committed.common_knowledge);
    expect(parsed.truth.motive).toMatch(/^Bertha was Toby's pumpkin/);
    expect(parsed.cover?.characters).toEqual(["toby", "hale"]);
  });

  it("parses a case with neither artwork field", () => {
    const graph = greenhouse();
    expect(graph.visual_direction).toBeUndefined();
    expect(graph.cover).toBeUndefined();
    expect(issues(graph)).toEqual([]);
  });

  it.each([
    ["one appearance fact", (graph: ClueGraphCase) => set(graph, "characters.dobbs.appearance", ["Old."]), "characters.dobbs.appearance"],
    ["no motive", (graph: ClueGraphCase) => set(graph, "truth.motive"), "truth.motive"],
    ["an empty cover", (graph: ClueGraphCase) => set(graph, "cover", { facts: [] }), "cover.facts"],
    ["unknown visual direction", (graph: ClueGraphCase) => set(graph, "visual_direction", { ...artwork.visual_direction, font: "serif" }), "visual_direction"],
  ])("rejects %s", (_name, breakIt, at) => {
    const graph = greenhouse();
    breakIt(graph);
    expect(ClueGraphCaseSchema.safeParse(graph).error?.issues.map((issue) => issue.path.join("."))).toContain(at);
  });

  it("rejects a cover naming nothing in the case", () => {
    const graph = { ...greenhouse(), cover: { facts: ["A pumpkin."], locations: ["moon"], characters: ["ghost"] } };
    expect(issues(graph)).toEqual([
      'cover.locations.0: Reference "moon" must name a location',
      'cover.characters.0: Reference "ghost" must name a character',
    ]);
  });

  it("gives the world view its facts, appearance and motive, and leaves artwork to the artwork view", () => {
    const view = buildClueGraphWorld(validateClueGraph({ ...greenhouse(), ...artwork }));
    expect(view.schema_version).toBe("clue-graph/5");
    expect(view.world.locations.find((place) => place.id === "workshop")?.description).toBe(
      committed.locations.workshop.facts.join(" "),
    );
    expect(view.world.characters.find((person) => person.id === "dobbs")?.appearance).toBe(
      "Mr. Dobbs is an old man in brown overalls. He wears slippers indoors.",
    );
    expect(view.ground_truth.why_it_happened).toBe(committed.truth.motive);
    expect(view).not.toHaveProperty("cover_image");
    expect(view.metadata).not.toHaveProperty("visual_direction");
  });

  it("refuses a case that still carries a reading age, naming the field", () => {
    const old = { ...greenhouse(), metadata: { ...greenhouse().metadata, target_age: 8 } };
    expect(issues(old)).toEqual([expect.stringMatching(/^metadata: Unrecognized key\(s\) in object: 'target_age'/)]);
    expect(Object.keys(committed.metadata)).not.toContain("target_age");
  });

  const cases = fs
    .readdirSync("blueprints/clue-graph")
    .filter((name) => name.endsWith(".json"))
    .map((name) => [name, validateClueGraph(JSON.parse(fs.readFileSync(`blueprints/clue-graph/${name}`, "utf8")))] as const);

  it.each(cases)("builds %s a world view of exactly its places, spots and people", (_name, graph) => {
    const view = buildClueGraphWorld(graph);
    const evidenceAt = (location: string, spot?: string) =>
      Object.entries(graph.clues)
        .filter(([, clue]) => clue.kind === "evidence" && clue.source.location === location && clue.source.spot === spot)
        .map(([id]) => id);
    expect(view.metadata.image_id).toBe(graph.metadata.image_id);
    expect(view.world.starting_location_id).toBe(graph.opening.location);
    expect(view.world.locations.map((place) => place.id)).toEqual(Object.keys(graph.locations));
    for (const place of view.world.locations) {
      const authored = graph.locations[place.id];
      expect(place.name).toBe(authored.name);
      expect(place.location_image_id).toBe(authored.location_image_id);
      expect(place.clues.map((clue) => clue.id)).toEqual(evidenceAt(place.id));
      expect(place.sub_locations.map((spot) => spot.name)).toEqual(authored.spots.map((spot) => spot.name));
      for (const [index, spot] of place.sub_locations.entries()) {
        const { revealed_by } = authored.spots[index];
        expect(spot.clues.map((clue) => clue.id)).toEqual(evidenceAt(place.id, spot.name));
        for (const clue of spot.clues) expect(clue.requires?.clue_ids).toEqual(revealed_by ? [revealed_by] : undefined);
      }
    }
    expect(view.world.characters.map((person) => person.id)).toEqual(Object.keys(graph.characters));
    for (const person of view.world.characters) {
      const authored = graph.characters[person.id];
      expect([person.first_name, person.location_id, person.portrait_image_id]).toEqual([
        authored.name,
        authored.location,
        authored.portrait_image_id,
      ]);
      expect(person.clues.map((clue) => clue.id)).toEqual(
        Object.entries(graph.clues)
          .filter(([, clue]) => clue.kind !== "evidence" && clue.source.character === person.id)
          .map(([id]) => id),
      );
      for (const stub of ["background", "stated_alibi", "motive", "flavor_knowledge", "actual_actions", "agendas", "tells"])
        expect(person).not.toHaveProperty(stub);
    }
    for (const stub of ["solution_paths", "red_herrings", "suspect_elimination_paths", "representation_note", "cover_image"]) expect(view).not.toHaveProperty(stub);
    expect(view.narrative.starting_knowledge).toEqual({ mystery_summary: graph.opening.facts[0] });
  });
});

describe("the clue graph command", () => {
  function run(args: string[]) {
    return spawnSync(process.execPath, ["scripts/validate-clue-graph.mjs", ...args], {
      encoding: "utf8",
      timeout: 5000,
    });
  }

  it("validates a file, and reports invalid cases, file errors and usage apart", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "clue-graph-"));
    const file = path.join(dir, "case.json");
    try {
      expect(run([GREENHOUSE])).toMatchObject({
        status: 0,
        stdout: `OK: ${GREENHOUSE} (clue-graph/5, 45 clues, 8 conclusions)\n`,
      });
      const broken = greenhouse();
      broken.conclusions.culprit_toby.rule = { all: ["toby_confession"] };
      fs.writeFileSync(file, JSON.stringify(broken));
      expect(run([file])).toMatchObject({
        status: 1,
        stderr: expect.stringContaining('["conclusions","culprit_toby","rule"]: Conclusion "culprit_toby" has one route'),
      });
      fs.writeFileSync(file, JSON.stringify({ ...greenhouse(), format: "clue-graph/1" }));
      expect(run([file])).toMatchObject({
        status: 1,
        stderr: expect.stringContaining('["format"]: Format "clue-graph/1" is not read: a case file is "clue-graph/5"'),
      });
      fs.writeFileSync(file, "{");
      expect(run([file])).toMatchObject({ status: 2, stderr: expect.stringContaining(file) });
      fs.writeFileSync(file, '{"format": "clue-graph/5", "format": "clue-graph/5"}');
      expect(run([file])).toMatchObject({ status: 2, stderr: expect.stringContaining("Duplicate JSON key") });
      expect(run([path.join(dir, "missing.json")])).toMatchObject({
        status: 2,
        stderr: expect.stringContaining("ENOENT"),
      });
      expect(run([])).toMatchObject({ status: 3, stderr: expect.stringContaining("usage:") });
      expect(run([file, "extra"])).toMatchObject({ status: 3 });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
