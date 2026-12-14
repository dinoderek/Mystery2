// The challenge checks code owns (`packages/shared/src/clue-graph-challenge.ts`,
// `docs/clue-graph.md`, "Validation"): an authored case carries the fields the
// story principles read, holds an earned decisive fact on every route to the
// culprit, hides the deed as its difficulty asks, and measures the difficulty
// it states. Every committed case passes; each broken fixture fails for its
// reason alone; a saved game's snapshot is checked for none of it.

import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { validateClueGraph, type ClueGraphCase } from "@my2/shared";
import { HIDDEN_DEED_PARTS, isEarned } from "../../../packages/shared/src/clue-graph-challenge.ts";

const CASES = "blueprints/clue-graph";
const load = (id: string): ClueGraphCase => validateClueGraph(JSON.parse(fs.readFileSync(`${CASES}/${id}.json`, "utf8")));
const MOCK = load("mock-case");
const mock = (): ClueGraphCase => structuredClone(MOCK);

function issues(value: unknown): string[] {
  try {
    validateClueGraph(value);
    return [];
  } catch (error) {
    if (!(error instanceof z.ZodError)) throw error;
    return error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`);
  }
}

/** The clue or conclusion at `id`, to edit in place. */
function entry(graph: ClueGraphCase, id: string): Record<string, unknown> {
  return (graph.clues[id] ?? graph.conclusions[id]) as unknown as Record<string, unknown>;
}

/** Each timeline event of the case, to edit in place. */
function events(graph: ClueGraphCase): { id: string; fact: string; deed?: true; concealed?: true }[] {
  return graph.truth.timeline.filter((each) => typeof each !== "string");
}

describe("the committed cases", () => {
  const ids = fs.readdirSync(CASES).filter((name) => name.endsWith(".json")).map((name) => name.replace(/\.json$/, ""));

  it("includes the shipped cases and the mock", () => {
    expect(ids).toContain("missing-rum-baba");
    expect(ids).toContain("mock-case");
  });

  it.each(ids)("%s names its window and passes every challenge check", (id) => {
    expect(load(id).truth.window).toBeDefined();
  });
});

describe("the fields an authored case carries", () => {
  it.each<[string, (graph: ClueGraphCase) => void, string]>([
    ["no difficulty", (graph) => delete graph.metadata.difficulty, "metadata.difficulty: An authored case states its difficulty: easy, medium or hard"],
    [
      "a timeline entry that is only text",
      (graph) => {
        graph.truth.timeline[0] = events(graph)[0].fact;
        delete graph.clues.alice_bakes_batch.event;
      },
      'truth.timeline.0: An authored timeline entry is an event, {"id", "fact"}, so clues can name it',
    ],
    ["no deed", (graph) => events(graph).forEach((event) => delete event.deed), "truth.timeline: No timeline event is marked as the deed (deed: true)"],
    [
      "no opening clue",
      (graph) => delete graph.clues.cookies_gone,
      'clues: No clue is given in the opening (reached: {"by": "opening"}): what in it bears on the answer is declared as a clue',
    ],
    [
      "no decisive clue or conclusion",
      (graph) => ["clue_jar", "clue_apron", "alice_confession"].forEach((id) => delete entry(graph, id).decisive),
      "clues: No clue or conclusion is marked decisive: the fact that singles out the culprit",
    ],
    [
      "a character without views",
      (graph) => delete graph.characters["char-bob"].views,
      'characters.char-bob.views: Character "char-bob" has no views: one short opinion of each other character they know',
    ],
    [
      "a character with empty views",
      (graph) => (graph.characters["char-bob"].views = {}),
      'characters.char-bob.views: Character "char-bob" has no views: one short opinion of each other character they know',
    ],
    [
      "a character without about",
      (graph) => delete graph.characters["char-alice"].about,
      'characters.char-alice.about: Character "char-alice" has no about: timeless facts about themselves and their world',
    ],
    [
      "a character with empty about, which the schema refuses",
      (graph) => (graph.characters["char-alice"].about = []),
      "characters.char-alice.about: Array must contain at least 1 element(s)",
    ],
  ])("are required: %s fails", (_name, breakIt, issue) => {
    const graph = mock();
    breakIt(graph);
    expect(issues(graph)).toEqual([issue]);
  });

  it("are not asked of a saved game's snapshot", () => {
    // The mock case with every field the challenge reads taken off.
    const graph = mock();
    delete graph.metadata.difficulty;
    graph.truth.timeline = events(graph).map((event) => event.fact);
    for (const [id, clue] of Object.entries(graph.clues)) {
      if (clue.reached?.by === "opening") {
        delete graph.clues[id];
        continue;
      }
      delete entry(graph, id).event;
      delete entry(graph, id).decisive;
    }
    for (const person of Object.values(graph.characters)) {
      delete person.views;
      delete person.about;
    }
    // An authored case is told of each missing field, and only of those.
    expect(issues(graph).map((issue) => issue.slice(0, issue.indexOf(":")))).toEqual([
      "metadata.difficulty",
      "truth.timeline.0",
      "truth.timeline.1",
      "truth.timeline.2",
      "truth.timeline.3",
      "truth.timeline",
      "clues",
      "clues",
      "characters.char-alice.views",
      "characters.char-alice.about",
      "characters.char-bob.views",
      "characters.char-bob.about",
    ]);
    expect(() => validateClueGraph(graph, { story: false })).not.toThrow();
  });
});

describe("the decisive fact", () => {
  it("is on every route to the culprit", () => {
    // The jar route, Bob cleared by his score sheet, is left with nothing decisive.
    const graph = mock();
    delete entry(graph, "clue_jar").decisive;
    expect(issues(graph)).toEqual([
      "conclusions.culprit_alice.rule: A route to the culprit holds no decisive fact: clue_jar, clue_score_sheet; every route holds one, and none survives without it",
    ]);
  });

  it("is earned: a decisive clue in a plain search is free", () => {
    // The decisive mark moved from the hidden jar to the score sheet, found by a plain search.
    const graph = mock();
    delete entry(graph, "clue_jar").decisive;
    entry(graph, "clue_score_sheet").decisive = true;
    expect(issues(graph)).toEqual([
      'clues.clue_score_sheet.decisive: Decisive clue "clue_score_sheet" is free: the fact that singles out the culprit is earned, behind a gate, in a hidden spot or a lie to catch',
    ]);
  });

  it("is earned: a decisive conclusion holding on free clues alone is free", () => {
    // Bob cleared rests on his score sheet alone.
    const graph = mock();
    entry(graph, "bob_cleared").decisive = true;
    expect(issues(graph)).toEqual([
      'conclusions.bob_cleared.decisive: Decisive conclusion "bob_cleared" holds on free clues alone (clue_score_sheet): one of them must be earned, behind a gate, in a hidden spot or a lie to catch',
    ]);
  });

  it("is not earned in a hidden spot the opening reveals", () => {
    const graph = mock();
    expect(isEarned(graph, "clue_jar")).toBe(true);
    // The pantry shelf revealed by the cookies the opening says are gone, not the crumbs.
    graph.locations["loc-kitchen"].spots[0].revealed_by = "cookies_gone";
    delete entry(graph, "cookies_gone").colour;
    expect(isEarned(graph, "clue_jar")).toBe(false);
    expect(issues(graph)).toEqual([
      'clues.clue_jar.decisive: Decisive clue "clue_jar" is free: the fact that singles out the culprit is earned, behind a gate, in a hidden spot or a lie to catch',
    ]);
  });

  it("counts a gated statement and a lie as earned, and an asked statement, a tell and opening evidence as free", () => {
    expect(["alice_confession", "alice_blames_bob", "clue_apron"].map((id) => isEarned(MOCK, id))).toEqual([true, true, true]);
    expect(["bob_saw_apron", "alice_flour", "cookies_gone", "clue_crumbs"].map((id) => isEarned(MOCK, id))).toEqual([
      false,
      false,
      false,
      false,
    ]);
  });
});

describe("the concealed deed", () => {
  it("reports a deed event no clue traces and not marked concealed", () => {
    const graph = mock();
    delete entry(graph, "clue_apron").event;
    delete entry(graph, "bob_saw_apron").event;
    expect(issues(graph)).toEqual([
      'truth.timeline.3: Deed event "alice_hides_apron" has no clue that traces it (event) and is not marked concealed',
    ]);
  });

  it("reports a deed event marked concealed that a clue traces", () => {
    const graph = mock();
    events(graph)[3].concealed = true;
    expect(issues(graph)).toEqual([
      'truth.timeline.3.concealed: Deed event "alice_hides_apron" is marked concealed, but clue_apron, bob_saw_apron trace it',
    ]);
  });

  it("reports a deed with every event concealed, leaving no trace", () => {
    const graph = mock();
    for (const id of Object.keys(graph.clues)) delete entry(graph, id).event;
    for (const event of events(graph)) if (event.deed) event.concealed = true;
    expect(issues(graph)).toEqual(["truth.timeline: Every deed event is concealed: the deed leaves no trace to find"]);
  });

  it("hides as many parts of the deed as the difficulty asks", () => {
    expect(HIDDEN_DEED_PARTS).toEqual({ easy: 0, medium: 1, hard: 2 });
    // The stopped clock has earned traces of the key in the willow and Sam hiding it in his basket.
    const graph = load("the-stopped-clock");
    expect(issues(graph)).toEqual([]);
    // Give both events a freely found trace.
    entry(graph, "river_signpost").event = "sam_hides_key_in_willow";
    entry(graph, "brick_door").event = "sam_hides_key_from_pike";
    expect(issues(graph)).toEqual([
      "truth.timeline: A medium case hides at least 1 part of the deed (a deed event concealed, or every trace of it earned); this one hides 0",
    ]);
  });
});

describe("the stated difficulty", () => {
  it("is the band the case measures", () => {
    // The midnight train measures medium; easy asks no part of the deed hidden, so only the band is wrong.
    const graph = load("midnight-train");
    graph.metadata.difficulty = "easy";
    expect(issues(graph)).toEqual([
      "metadata.difficulty: The case measures medium (barriers 0, lies 0, depth 1 at the fewest); metadata.difficulty says easy",
    ]);
  });
});
