// Lore: what the narrator made up and told, as the contract reads it, the turn
// keeps it, and later turns are handed it (`packages/game-engine/src/clue-graph/lore.ts`).

import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { buildClueGraphWorld, validateClueGraph, type ClueGraphCase } from "@my2/shared";
import { parseGraphSearchOutput, parseGraphTalkOutput } from "../../../packages/game-engine/src/ai-contracts.ts";
import { buildGraphSearchAIContext, buildGraphTalkAIContext, buildMoveContext, buildTalkEndContext } from "../../../packages/game-engine/src/ai-context.ts";
import { mockGraphSearch, mockGraphTalk } from "../../../packages/game-engine/src/ai-provider.ts";
import { replay } from "../../../packages/game-engine/src/clue-graph/play.ts";
import { hasSomethingToHide } from "../../../packages/game-engine/src/clue-graph/talk-state.ts";
import { buildGraphSearchContext, buildGraphTalkContext } from "../../../packages/game-engine/src/clue-graph/narrator-context.ts";
import {
  acceptLore,
  LORE_FACT_WORDS,
  LORE_IN_CONTEXT,
  LORE_PER_TURN,
  liesOf,
  loreOf,
  namedInLine,
  selectLore,
  type LoreEntry,
} from "../../../packages/game-engine/src/clue-graph/lore.ts";
import { buildNarrationPrompt, buildRoleRequest } from "../../../packages/game-engine/src/role-request.ts";

function greenhouse(): ClueGraphCase {
  return validateClueGraph(JSON.parse(fs.readFileSync("blueprints/clue-graph/greenhouse-prizewinner.json", "utf8")));
}

/** A history whose rows each saved the given lore, as a turn does. */
function told(...entries: LoreEntry[][]) {
  return entries.map((lore, index) => ({ sequence: index + 2, event_type: "search", actor: "system", narration: "…", payload: { lore } }));
}

const CAT: LoreEntry = { about: { character: "dobbs" }, fact: "Mr. Dobbs has a fat ginger cat called Biscuit." };
const ROBIN: LoreEntry = { about: { location: "greenhouse" }, fact: "A robin sits on the water butt." };
const LEEKS: LoreEntry = { about: { location: "thorne_garden" }, fact: "The leeks are tied with red string." };

describe("the lore contract", () => {
  it("reads no lore, or what entries it is given, as given", () => {
    expect(parseGraphTalkOutput({ narration: "Hi." }).lore).toEqual([]);
    expect(parseGraphTalkOutput({ narration: "Hi.", lore: [CAT, ROBIN] }).lore).toEqual([CAT, ROBIN]);
    expect(parseGraphSearchOutput({ narration: "Dust.", lore: [ROBIN] }).lore).toEqual([ROBIN]);
  });

  it("never fails on bad lore: each entry is read as far as it goes, for the turn to drop", () => {
    expect(parseGraphTalkOutput({ narration: "Hi.", lore: "a cat" }).lore).toEqual([{ about: {}, fact: "" }]);
    expect(parseGraphTalkOutput({ narration: "Hi.", lore: null }).lore).toEqual([]);
    expect(
      parseGraphSearchOutput({ narration: "Dust.", lore: [42, { about: { location: 7, character: "dobbs" }, fact: 3 }, { fact: "Loose." }] }).lore,
    ).toEqual([
      { about: {}, fact: "" },
      { about: { character: "dobbs" }, fact: "" },
      { about: {}, fact: "Loose." },
    ]);
    // A search not understood still keeps what it told.
    expect(parseGraphSearchOutput({ narration: "What?", input_understood: false, lore: [ROBIN] }).lore).toEqual([ROBIN]);
  });
});

describe("the lore a turn keeps", () => {
  const graph = greenhouse();

  it("keeps entries the case can place, an exact name, with or without its \"the\", standing for its id", () => {
    expect(acceptLore(graph, [CAT, { about: { location: "The Greenhouse" }, fact: " A robin sings. " }])).toEqual({
      kept: [CAT, { about: { location: "greenhouse" }, fact: "A robin sings." }],
      dropped: [],
    });
    expect(acceptLore(graph, [{ about: { location: "greenhouse " }, fact: "Warm." }, { about: { location: "the potting shed" }, fact: "Dusty." }]).kept).toEqual([
      { about: { location: "greenhouse" }, fact: "Warm." },
      { about: { location: "potting_shed" }, fact: "Dusty." },
    ]);
    expect(acceptLore(graph, [{ about: { character: "Mr Dobbs" }, fact: "Tall." }]).kept).toEqual([{ about: { character: "dobbs" }, fact: "Tall." }]);
    // The id in other words stands for it; two people whose names read the same are neither, unless named exactly.
    expect(acceptLore(graph, [{ about: { location: "Thorne Garden" }, fact: "Neat." }]).kept).toEqual([{ about: { location: "thorne_garden" }, fact: "Neat." }]);
    const twoThornes = { ...graph, characters: { ...graph.characters, mia: { ...graph.characters.mia, name: "Mrs. Thorne" } } };
    expect(acceptLore(twoThornes, [{ about: { character: "Thorne" }, fact: "Tall." }]).dropped.map((drop) => drop.reason)).toEqual(["unknown_id"]);
    expect(acceptLore(twoThornes, [{ about: { character: "Mrs. Thorne" }, fact: "Tall." }]).kept).toEqual([{ about: { character: "mia" }, fact: "Tall." }]);
  });

  it("drops an entry naming an unknown id, nothing, no fact, too many words, or past the count", () => {
    expect([LORE_PER_TURN, LORE_FACT_WORDS]).toEqual([4, 40]);
    const long = { about: { location: "greenhouse" }, fact: Array.from({ length: 41 }, () => "word").join(" ") };
    const exactly40 = { about: { location: "greenhouse" }, fact: Array.from({ length: 40 }, () => "word").join(" ") };
    const unknown = { about: { location: "greenhouse", character: "nobody" }, fact: "Two people." };
    const { kept, dropped } = acceptLore(graph, [unknown, { about: {}, fact: "Floating." }, { about: { location: "greenhouse" }, fact: " " }, long, exactly40, CAT, LEEKS, ROBIN, ROBIN]);
    expect(kept).toEqual([exactly40, CAT, LEEKS, ROBIN]);
    expect(dropped.map((drop) => [drop.entry, drop.reason])).toEqual([
      [unknown, "unknown_id"],
      [{ about: {}, fact: "Floating." }, "names_nothing"],
      [{ about: { location: "greenhouse" }, fact: " " }, "no_fact"],
      [long, "too_long"],
      [ROBIN, "over_count"],
    ]);
  });
});

describe("the lore a turn is handed", () => {
  const graph = greenhouse();

  it("reads every saved entry in order, and skips rows and entries that hold none", () => {
    const history = [...told([CAT]), { payload: null }, { payload: { lore: "x" } }, ...told([ROBIN, { fact: 3 } as never])];
    expect(loreOf(history)).toEqual([CAT, ROBIN]);
  });

  it("names a place or person by id, name, a name without its article, or a word of a person's name", () => {
    const named = (line: string) => {
      const { locations, characters } = namedInLine(graph, line);
      return [[...locations], [...characters]];
    };
    expect(named("Was Dobbs in the potting shed?")).toEqual([["potting_shed"], ["dobbs"]]);
    // A place named for a person names them too.
    expect(named("ask about thorne_garden and Ms. Hale")).toEqual([["thorne_garden"], ["hale", "thorne"]]);
    expect(named("Mr. Dobbs's Workshop")).toEqual([["workshop"], ["dobbs"]]);
    // However a child writes the name: no full stop, a curly apostrophe, no apostrophe at all.
    expect(named("What are the leeks in Mr Thorne's garden tied with?")).toEqual([["thorne_garden"], ["thorne"]]);
    expect(named("in Mr. Thorne\u2019s garden")).toEqual([["thorne_garden"], ["thorne"]]);
    expect(named("what about thornes garden")).toEqual([["thorne_garden"], []]);
    expect(named("THE POTTING-SHED")).toEqual([["potting_shed"], []]);
    // A place by the last word of its name, when no other place's ends the same.
    expect(named("what is in the shed?")).toEqual([["potting_shed"], []]);
    expect(named("did you go in the garden?")).toEqual([["thorne_garden"], []]);
    // "this" or "that" points at where the player stands, not at the place it would name.
    expect(named("Were you in this shed all night?")).toEqual([[], []]);
    expect(named("Was that garden locked?")).toEqual([[], []]);
    const twoHalls = { ...graph, locations: { ...graph.locations, workshop: { ...graph.locations.workshop, name: "The Dining Hall" }, greenhouse: { ...graph.locations.greenhouse, name: "The Great Hall" } } };
    expect([...namedInLine(twoHalls, "meet me in the hall").locations]).toEqual([]);
    expect([...namedInLine(twoHalls, "meet me in the great hall").locations]).toEqual(["greenhouse"]);
    // A single word takes no plural: "the reeds" is not Mrs. Reed.
    const reed = { ...graph, characters: { ...graph.characters, mia: { ...graph.characters.mia, name: "Mrs. Reed" } } };
    expect([...namedInLine(reed, "search the reeds").characters]).toEqual([]);
    expect([...namedInLine(reed, "ask Mrs Reed").characters]).toEqual(["mia"]);
    // A title alone names nobody, and a word inside another names nothing.
    expect(named("Mr. Mrs. tobyish greenhousekeeper")).toEqual([[], []]);
    expect(namedInLine(graph, null).locations.size).toBe(0);
    // A hyphenated name is named with or without its hyphen.
    const hyphened = { ...graph, locations: { ...graph.locations, greenhouse: { ...graph.locations.greenhouse, name: "The Glass-House" } } };
    expect([...namedInLine(hyphened, "Was it in the glass-house?").locations]).toEqual(["greenhouse"]);
    expect([...namedInLine(hyphened, "the glass house").locations]).toEqual(["greenhouse"]);
    const marybeth = { ...graph, characters: { ...graph.characters, mia: { ...graph.characters.mia, name: "Mary-Beth Cole" } } };
    expect([...namedInLine(marybeth, "Where is Mary-Beth?").characters]).toEqual(["mia"]);
  });

  it("picks the entries about where the turn is, who is being talked to, or what the line names", () => {
    const history = told([CAT], [ROBIN], [LEEKS]);
    const facts = (focus: Parameters<typeof selectLore>[2]) => selectLore(graph, history, focus).map((entry) => entry.fact);
    expect(facts({ location: "greenhouse" })).toEqual([ROBIN.fact]);
    expect(facts({ location: "workshop", character: "dobbs" })).toEqual([CAT.fact]);
    expect(facts({ location: "workshop", line: "What grows in Mr. Thorne's garden?" })).toEqual([LEEKS.fact]);
    expect(facts({ location: "greenhouse", line: "Does Dobbs have a pet?" })).toEqual([CAT.fact, ROBIN.fact]);
    expect(facts({ location: "potting_shed" })).toEqual([]);
    expect(selectLore(graph, history, { location: "workshop", character: "dobbs" })).toEqual([{ about: "Mr. Dobbs", fact: CAT.fact }]);
    expect(selectLore(graph, told([{ about: { location: "workshop", character: "dobbs" }, fact: "Both." }]), { location: "workshop" })).toEqual([
      { about: "Mr. Dobbs, Mr. Dobbs's Workshop", fact: "Both." },
    ]);
  });

  it("counts a detail retold and saved again once, where it was last told", () => {
    const lore = selectLore(graph, told([CAT], [ROBIN], [{ ...CAT, fact: ` ${CAT.fact.toUpperCase()}` }], [LEEKS]), { location: "greenhouse", character: "dobbs" });
    expect(lore.map((entry) => entry.fact)).toEqual([ROBIN.fact, ` ${CAT.fact.toUpperCase()}`]);
  });

  it("hands the newest entries, newest last, at most twenty", () => {
    const many = Array.from({ length: LORE_IN_CONTEXT + 5 }, (_, index) => [{ about: { location: "greenhouse" }, fact: `Detail ${index}.` }]);
    const lore = selectLore(graph, told(...many), { location: "greenhouse" });
    expect(lore).toHaveLength(LORE_IN_CONTEXT);
    expect(lore[0].fact).toBe("Detail 5.");
    expect(lore.at(-1)?.fact).toBe(`Detail ${LORE_IN_CONTEXT + 4}.`);
  });

  it("reaches the talk, search, farewell and arrival contexts and the arrival prompt, and is absent when there is none", async () => {
    const blueprint = buildClueGraphWorld(graph);
    const history = [
      { sequence: 2, event_type: "move", actor: "system", narration: "…", payload: { location_id: "workshop", clue_graph: { type: "move", location: "workshop" } } },
      ...told([CAT], [{ about: { location: "workshop" }, fact: "The kettle whistles." }]).map((row) => ({ ...row, sequence: row.sequence + 1 })),
    ];
    const session = { mode: "talk" as const, current_location_id: "workshop", current_talk_character_id: "dobbs", action_count: 3 };
    const common = { game_id: "g", session, blueprint, reading_age: 9, conversation_history: history };
    const talk = buildGraphTalkAIContext({ ...common, character_id: "dobbs", location_id: "workshop", player_input: "Hello" });
    expect(talk.graph_talk_context?.lore?.map((entry) => entry.fact)).toEqual([CAT.fact, "The kettle whistles."]);
    const farewell = buildTalkEndContext({ ...common, character_id: "dobbs", location_id: "workshop" });
    const farewellPrompt = await buildRoleRequest({ role: "talk_end", ...common, character_id: "dobbs", location_id: "workshop" });
    expect(farewellPrompt.prompt).toContain("- talk_context.lore: details already told in this game. Repeat them the same way; never contradict them.");
    expect(farewell.talk_context?.lore).toEqual(talk.graph_talk_context?.lore?.map((entry, index) => ({ ...entry, about: ["Mr. Dobbs", "Mr. Dobbs's Workshop"][index] })));
    const search = buildGraphSearchAIContext({ ...common, location_id: "workshop", search_query: null });
    expect(search.graph_search_context?.lore).toEqual([{ about: "Mr. Dobbs's Workshop", fact: "The kettle whistles." }]);
    // An arrival shows who stands there, so it also gets what was told of them.
    const arrival = buildMoveContext({ ...common, destination_id: "workshop", has_visited_before: true });
    expect(arrival.move_context?.lore).toEqual([{ about: "Mr. Dobbs", fact: CAT.fact }, ...search.graph_search_context!.lore!]);
    const prompt = buildNarrationPrompt({ role: "ambience", game_id: "g", blueprint, reading_age: 9, destination_id: "workshop", conversation_history: history });
    expect(prompt).toContain(
      `lore: details already told in this game. Repeat them the same way; never contradict them.\n- Mr. Dobbs: ${CAT.fact}\n- Mr. Dobbs's Workshop: The kettle whistles.`,
    );
    expect(buildNarrationPrompt({ role: "ambience", game_id: "g", blueprint, reading_age: 9, destination_id: "greenhouse", conversation_history: history })).not.toContain("lore:");
    expect(buildGraphSearchAIContext({ ...common, location_id: "greenhouse", search_query: null }).graph_search_context).not.toHaveProperty("lore");
  });
});

describe("the mock narrator's lore", () => {
  const graph = greenhouse();
  const atThorne = replay(graph, [{ type: "move", location: "thorne_garden" }]);

  it("tells one detail of a character met for the first time, and none on a later greeting or line", () => {
    const first = parseGraphTalkOutput(mockGraphTalk(buildGraphTalkContext(graph, atThorne, "thorne", true), null));
    expect(first.lore).toEqual([{ about: { character: "thorne" }, fact: "Mr. Thorne hums the same little tune when thinking." }]);
    expect(first.narration).toContain(first.lore[0].fact);
    const met = replay(graph, [{ type: "move", location: "thorne_garden" }, { type: "talk", character: "thorne" }]);
    expect(parseGraphTalkOutput(mockGraphTalk(buildGraphTalkContext(graph, met, "thorne", true), null)).lore).toEqual([]);
    expect(parseGraphTalkOutput(mockGraphTalk(buildGraphTalkContext(graph, met, "thorne", false), "Hello")).lore).toEqual([]);
    expect(parseGraphTalkOutput(mockGraphTalk(buildGraphTalkContext(graph, met, "thorne", false), "xzqv")).lore).toEqual([]);
  });

  it("tells one detail of a room on a look around it that no lore describes yet, and none otherwise", () => {
    const look = parseGraphSearchOutput(mockGraphSearch(buildGraphSearchContext(graph, atThorne, null)));
    expect(look.lore).toEqual([{ about: { location: "thorne_garden" }, fact: "A small brown moth flutters past you in Mr. Thorne's Garden." }]);
    expect(look.narration).toContain(look.lore[0].fact);
    const described = [{ about: "Mr. Thorne's Garden", fact: look.lore[0].fact }];
    expect(parseGraphSearchOutput(mockGraphSearch(buildGraphSearchContext(graph, atThorne, null, described))).lore).toEqual([]);
    // Lore about someone whose name holds the room's does not describe the room.
    const namesake = [{ about: "Mr. Thorne's Gardener", fact: "He whistles." }];
    expect(parseGraphSearchOutput(mockGraphSearch(buildGraphSearchContext(graph, atThorne, null, namesake))).lore).toHaveLength(1);
    expect(parseGraphSearchOutput(mockGraphSearch(buildGraphSearchContext(graph, atThorne, "the ladder"))).lore).toEqual([]);
    expect(parseGraphSearchOutput(mockGraphSearch(buildGraphSearchContext(graph, atThorne, "xzqv"))).lore).toEqual([]);
  });
});

describe("a character's own lies", () => {
  const ALICE = { says: "Alice says the jar was full.", why: "She ate the cookies." };

  it("may be told only by a character with something to hide: a secret not out, or a lie not taken back", () => {
    const graph = validateClueGraph(JSON.parse(fs.readFileSync("blueprints/clue-graph/mock-case.json", "utf8")));
    const talk = (character: string) => ({ type: "talk" as const, character });
    const line = (character: string, opened: string[]) => ({ type: "line" as const, character, opened, asked: [], seen: [] });
    expect(hasSomethingToHide(graph, replay(graph, []), "char-alice")).toBe(true);
    // Bob hides nothing, and has no lie to keep up.
    expect(hasSomethingToHide(graph, replay(graph, []), "char-bob")).toBe(false);
    const confessed = replay(graph, [
      talk("char-alice"),
      { type: "search", spot: "the pantry shelf" },
      { type: "move", location: "loc-living-room" },
      { type: "search" },
      { type: "move", location: "loc-kitchen" },
      talk("char-alice"),
      line("char-alice", ["alice_takes_back"]),
      line("char-alice", ["alice_confession"]),
    ]);
    expect(confessed.retracted).toEqual(["alice_blames_bob"]);
    expect(hasSomethingToHide(graph, confessed, "char-alice")).toBe(false);
    // With every secret out, a false statement not taken back is still something to hide.
    const lyingStill = { ...confessed, retracted: [] };
    expect(hasSomethingToHide(graph, lyingStill, "char-alice")).toBe(true);
  });

  it("are read back for their teller only, oldest first, each once, skipping what is not a lie", () => {
    const rows = [
      { payload: { lies: [{ character: "char-alice", ...ALICE }] } },
      { payload: { lies: [{ character: "char-bob", says: "Bob says it rained.", why: "No reason." }] } },
      { payload: { lies: "junk" } },
      { payload: null },
      { payload: { lies: [{ character: "char-alice", says: "Alice says the jar was FULL.", why: "Again." }, { character: "char-alice", says: 3 }] } },
      { payload: { lies: [{ character: "char-alice", says: "Alice says Bob took them.", why: "To blame Bob." }] } },
    ];
    expect(liesOf(rows, "char-alice")).toEqual([ALICE, { says: "Alice says Bob took them.", why: "To blame Bob." }]);
    expect(liesOf(rows, "char-bob")).toEqual([{ says: "Bob says it rained.", why: "No reason." }]);
    expect(liesOf(rows, "nobody")).toEqual([]);
  });
});
