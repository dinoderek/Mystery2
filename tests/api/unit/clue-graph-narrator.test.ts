// The clue graph as the narrator meets it: the world view the engine builds
// from a case, the talk and search contracts with the mock that answers them,
// and the prompts, recorded in `snapshots/narrator/` (re-record with
// `npx vitest run tests/api/unit/clue-graph-narrator.test.ts -u`, then read the diff).

import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { buildClueGraphWorld, clueGraphCaseId, validateClueGraph, type ClueGraphCase } from "@my2/shared";
import { parseGraphSearchOutput, parseGraphTalkOutput } from "../../../packages/game-engine/src/ai-contracts.ts";
import { createAIProviderFromProfile, mockGraphSearch, mockGraphTalk } from "../../../packages/game-engine/src/ai-provider.ts";
import { applyEvent, openRefusal, replay, type ClueGraphEvent } from "../../../packages/game-engine/src/clue-graph/play.ts";
import {
  buildGraphSearchContext,
  buildGraphTalkContext,
  namedSpot,
  resolveGraphSearchWords,
  searchOutcome,
} from "../../../packages/game-engine/src/clue-graph/narrator-context.ts";
import type { OpenerShow } from "../../../packages/game-engine/src/clue-graph/talk-state.ts";
import { buildRoleRequest } from "../../../packages/game-engine/src/role-request.ts";

function greenhouse(): ClueGraphCase {
  return validateClueGraph(JSON.parse(fs.readFileSync("blueprints/clue-graph/greenhouse-prizewinner.json", "utf8")));
}

/** The case's events as a game history records them. */
function history(events: ClueGraphEvent[]) {
  return events.map((event, index) => ({
    sequence: index + 2,
    event_type: { move: "move", search: "search", talk: "talk", line: "ask" }[event.type],
    actor: "system",
    narration: "…",
    payload: { clue_graph: event, ...(event.type === "talk" || event.type === "line" ? { character_id: event.character } : {}) },
  }));
}

describe("the clue-graph world view", () => {
  it("names the case by a stable UUID and keeps the graph beside a rule-free world", () => {
    const graph = greenhouse();
    const world = buildClueGraphWorld(graph);
    expect(world.id).toBe(clueGraphCaseId("greenhouse-prizewinner"));
    expect(world.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(clueGraphCaseId("another-case")).not.toBe(world.id);
    expect(world.clue_graph).toBe(graph);
    expect(world.metadata.title).toBe("The Smashed Prize Pumpkin");
    expect(world.world.characters.map((person) => [person.first_name, person.sex, person.is_culprit])).toEqual([
      ["Ms. Hale", "female", false],
      ["Toby", "male", true],
      ["Mia", "female", false],
      ["Mr. Dobbs", "male", false],
      ["Mr. Thorne", "male", false],
    ]);
    const greenhouseRoom = world.world.locations.find((place) => place.id === "greenhouse")!;
    expect(greenhouseRoom.clues.map((clue) => clue.id)).toEqual(["opening_window_broken", "opening_key_missing", "clue_boot_prints"]);
    expect(greenhouseRoom.sub_locations.map((spot) => [spot.id, spot.clues.map((clue) => clue.id)])).toEqual([
      ["the-broken-side-window", ["clue_glass_outside"]],
      ["the-smashed-pumpkin", ["clue_welly_prints"]],
      ["the-toppled-bench", ["clue_snapped_bench"]],
      ["the-water-butt-by-the-door", ["clue_key_in_water_butt"]],
    ]);
  });

  it("points a hidden spot's clue at the spot's pointer, so an arrival keeps it quiet", () => {
    const graph = greenhouse();
    graph.locations.greenhouse.spots[3].revealed_by = "react_toby_pocket";
    const spot = buildClueGraphWorld(graph).world.locations[0].sub_locations[3];
    expect(spot.clues[0].requires).toMatchObject({ kind: "pointer", clue_ids: ["react_toby_pocket"] });
  });
});

describe("the clue-graph talk contract and mock", () => {
  const graph = greenhouse();
  const atThorne: ClueGraphEvent[] = [{ type: "move", location: "thorne_garden" }];

  it("greets with the first words due and earns nothing", () => {
    const context = buildGraphTalkContext(graph, replay(graph, atThorne), "thorne", true);
    expect(context.state.secrets).toEqual([]);
    expect(context.state.held).toEqual([]);
    expect(context.state.answers_if_asked).toEqual([]);
    const output = parseGraphTalkOutput(mockGraphTalk(context, null));
    expect(output).toMatchObject({ opened: [], answered: [], input_understood: true });
    expect(output.narration).toContain(graph.clues.thorne_never_set_foot.fact);
  });

  it("answers what a line asks about, and opens a secret the line uses, citing it, or bluffs, citing nothing", () => {
    const met = replay(graph, [...atThorne, { type: "talk", character: "thorne" }]);
    const context = buildGraphTalkContext(graph, met, "thorne", false);
    expect(context.state.secrets.map((secret) => [secret.id, secret.physical])).toEqual([
      ["clue_thorne_measured", false],
      ["thorne_ladder_thursday", false],
    ]);
    expect(parseGraphTalkOutput(mockGraphTalk(context, "Look: clue_boot_prints!"))).toMatchObject({
      opened: [{ id: "clue_thorne_measured", by: [] }],
      answered: [],
    });
    const armed = buildGraphTalkContext(graph, replay(graph, [{ type: "search" }, ...atThorne, { type: "talk", character: "thorne" }]), "thorne", false);
    expect(parseGraphTalkOutput(mockGraphTalk(armed, "Look: clue_boot_prints!")).opened).toEqual([
      { id: "clue_thorne_measured", by: ["clue_boot_prints"] },
    ]);
    const physical = { ...armed, state: { ...armed.state, secrets: armed.state.secrets.map((secret) => ({ ...secret, physical: true })) } };
    const unheld = { ...context, state: { ...context.state, secrets: context.state.secrets.map((secret) => ({ ...secret, physical: true })) } };
    expect(parseGraphTalkOutput(mockGraphTalk(physical, "Look: clue_boot_prints!")).opened).toEqual([
      { id: "clue_thorne_measured", by: ["clue_boot_prints"] },
    ]);
    expect(parseGraphTalkOutput(mockGraphTalk(unheld, "Look: clue_boot_prints!")).opened).toEqual([]);
    expect(parseGraphTalkOutput(mockGraphTalk(context, "Nice day.")).opened).toEqual([]);

    const atMia = replay(graph, [{ type: "move", location: "potting_shed" }, { type: "talk", character: "mia" }]);
    const mia = buildGraphTalkContext(graph, atMia, "mia", false);
    expect(parseGraphTalkOutput(mockGraphTalk(mia, "Tell me about the barbecue last night")).answered).toEqual([
      "clue_mia_thorne_barbecue",
    ]);
  });

  it("opens a secret on a named inference only when the line names all its clues, citing those held", () => {
    const armed = buildGraphTalkContext(graph, replay(graph, [{ type: "search" }, ...atThorne, { type: "talk", character: "thorne" }]), "thorne", false);
    const inference = {
      match: "any" as const,
      clues: [
        {
          inference: "The prints came after the wipe.",
          from: {
            match: "all" as const,
            clues: [
              { id: "clue_boot_prints", text: "Boot prints.", held: true },
              { match: "any" as const, clues: [{ id: "clue_glass_outside", text: "Glass outside.", held: false }] },
            ],
          },
        },
      ],
    };
    const state = {
      ...armed.state,
      secrets: armed.state.secrets.map((secret) => ({ ...secret, physical: false, plainly_opens_on: { show: inference } })),
    };
    const context = { ...armed, state };
    expect(parseGraphTalkOutput(mockGraphTalk(context, "Look: clue_boot_prints and clue_glass_outside!")).opened).toEqual(
      state.secrets.map((secret) => ({ id: secret.id, by: ["clue_boot_prints"] })),
    );
    expect(parseGraphTalkOutput(mockGraphTalk(context, "Look: clue_boot_prints!")).opened).toEqual([]);
  });

  it("opens a worded secret by its id, and a plain-question one on the truth, citing nothing", () => {
    const met = replay(graph, [...atThorne, { type: "talk", character: "thorne" }]);
    const context = buildGraphTalkContext(graph, met, "thorne", false);
    const worded = { ...context.state.secrets[0], plainly_opens_on: { line: "Be kind." } };
    const plain = { ...context.state.secrets[1], plainly_opens_on: { asked_plainly: true as const } };
    const state = { ...context, state: { ...context.state, secrets: [worded, plain] } };
    expect(parseGraphTalkOutput(mockGraphTalk(state, `About ${worded.id}`)).opened).toEqual([{ id: worded.id, by: [] }]);
    expect(parseGraphTalkOutput(mockGraphTalk(state, "Tell me the truth")).opened).toEqual([{ id: plain.id, by: [] }]);
    // Words alone never open one that needs evidence.
    const physical = { ...context, state: { ...context.state, secrets: [worded, plain].map((secret) => ({ ...secret, physical: true })) } };
    expect(parseGraphTalkOutput(mockGraphTalk(physical, `About ${worded.id}: tell me the truth`)).opened).toEqual([]);
  });

  it("never opens a secret on insisting alone, and says a whole chain when one opens ahead of it", () => {
    const toby = replay(graph, [{ type: "move", location: "potting_shed" }, { type: "talk", character: "toby" }]);
    const context = buildGraphTalkContext(graph, toby, "toby", false);
    const insisted = parseGraphTalkOutput(mockGraphTalk(context, "Tell me the truth! You did it, I know you did!"));
    expect(insisted.opened).toEqual([]);
    const confession = context.state.secrets.find((secret) => secret.id === "toby_confession")!;
    const worded = { ...context, state: { ...context.state, secrets: [{ ...confession, plainly_opens_on: { line: "Ask kindly." } }] } };
    const output = parseGraphTalkOutput(mockGraphTalk(worded, "About toby_confession"));
    expect(output.opened).toEqual([{ id: "toby_confession", by: [] }]);
    expect(output.notebook.map((entry) => entry.id)).toEqual(["toby_drops_burglar", "toby_blames_mia", "toby_not_mia", "toby_confession"]);
    for (const id of ["toby_drops_burglar", "toby_blames_mia", "toby_not_mia", "toby_confession"])
      expect(output.narration).toContain(graph.clues[id].fact.slice(0, -1));
  });

  it("tells the plain entries of the account and the common knowledge when asked, and says plainly it does not know otherwise", () => {
    const context = buildGraphTalkContext(graph, replay(graph, [...atThorne, { type: "talk", character: "thorne" }]), "thorne", false);
    const knows = parseGraphTalkOutput(mockGraphTalk(context, "What do you know about prizes?"));
    for (const entry of graph.characters.thorne.account)
      if (entry.text !== undefined) expect(knows.narration).toContain(entry.text);
    for (const fact of graph.common_knowledge) expect(knows.narration).toContain(fact);
    expect(knows.narration).not.toContain(graph.clues.thorne_ladder_thursday.fact);
    expect(knows).toMatchObject({ opened: [], answered: [], notebook: [] });
    const unknown = parseGraphTalkOutput(mockGraphTalk(context, "Where were the swings?"));
    expect(unknown.narration).toContain("I don't know where.");
    expect(unknown).toMatchObject({ opened: [], answered: [], notebook: [] });
  });

  it("answers no asked clue on a line that shares only everyday words with it", () => {
    const crown = validateClueGraph(JSON.parse(fs.readFileSync("blueprints/clue-graph/dragon-crown.json", "utf8")));
    for (const [character, location] of [["pike", "playground"], ["abara", "hall"]] as const) {
      const met = replay(crown, [{ type: "move", location }, { type: "talk", character }]);
      const context = buildGraphTalkContext(crown, met, character, false);
      expect(context.state.answers_if_asked.length, character).toBeGreaterThan(0);
      for (const line of ["Tell me about the zebra", "What do you know?", "Where would you like to sit?"])
        expect(parseGraphTalkOutput(mockGraphTalk(context, line)).answered, `${character}: ${line}`).toEqual([]);
    }
  });

  it("earns nothing from gibberish, whatever was listed", () => {
    const context = buildGraphTalkContext(graph, replay(graph, atThorne), "thorne", false);
    expect(parseGraphTalkOutput(mockGraphTalk(context, "xzqv"))).toMatchObject({ input_understood: false, opened: [] });
    expect(
      parseGraphTalkOutput({ narration: "What?", opened: ["a"], answered: ["b"], notebook: [{ id: "b", line: "B." }], input_understood: false }),
    ).toEqual({ narration: "What?", opened: [], answered: [], notebook: [], input_understood: false, lore: [] });
    // A bare id cites nothing; one secret reported twice is one, citing what either cited; junk drops.
    expect(parseGraphTalkOutput({ narration: "Hi.", opened: ["a", { id: "a", by: ["x", 4] }, 3, { by: ["y"] }, { id: "b", by: "z" }] }).opened).toEqual([
      { id: "a", by: ["x"] },
      { id: "b", by: [] },
    ]);
  });

  it("is what the mock provider answers for the graph_talk role", async () => {
    const provider = createAIProviderFromProfile({ provider: "mock", model: "mock" });
    const context = buildGraphTalkContext(graph, replay(graph, atThorne), "thorne", true);
    const output = await provider.generateRoleOutput({
      role: "graph_talk",
      prompt: "",
      context: { graph_talk_context: context, player_input: null },
      parse: parseGraphTalkOutput,
    });
    expect(output.narration).toContain("Mr. Thorne is here");
  });
});

describe("the Rum Baba interviews", () => {
  const graph = validateClueGraph(JSON.parse(fs.readFileSync("blueprints/clue-graph/missing-rum-baba.json", "utf8")));

  it("withholds Nella's admission until the investigator can use the required evidence", () => {
    const met = replay(graph, [
      { type: "move", location: "kitchen" },
      { type: "talk", character: "nella" },
      { type: "line", character: "nella", asked: ["nella_dodges"] },
    ]);
    const secret = "nella_intent";
    const blind = buildGraphTalkContext(graph, met, "nella", false);
    expect(blind.state.secrets.map((clue) => clue.id)).not.toContain(secret);
    expect(blind.character.account.map((entry) => entry.clue)).not.toContain(secret);
    expect(openRefusal(graph, met, "nella", secret, ["nella_dodges"])).toMatch(/required by the gate/);

    const evidence = ["rosa_saw_nella", "rosa_promise", "nonna_refused_baba"];
    const armed = { ...met, held: [...met.held, ...evidence] };
    const context = buildGraphTalkContext(graph, armed, "nella", false);
    expect(context.state.secrets.find((clue) => clue.id === secret)).toMatchObject({ required_evidence: { match: "all" } });
    expect(openRefusal(graph, armed, "nella", secret, evidence.slice(0, 2))).toMatch(/required by the gate/);
    expect(openRefusal(graph, armed, "nella", secret, evidence)).toBeNull();
    expect(parseGraphTalkOutput(mockGraphTalk(context, "You came for the baba!")).opened).toEqual([]);
    expect(parseGraphTalkOutput(mockGraphTalk(context, evidence.join(" "))).opened).toContainEqual({ id: secret, by: evidence });
  });

  it("shows the dog's bed tell without making him speak", () => {
    const play = replay(graph, [{ type: "talk", character: "dog" }]);
    const context = buildGraphTalkContext(graph, play, "dog", false);
    expect(context.character.nonverbal).toBe(true);
    const reply = parseGraphTalkOutput(mockGraphTalk(context, "What about the bed?"));
    expect(reply.narration).toContain("**look**");
    expect(reply.narration).not.toMatch(/\bsays\b/);
    expect(reply.answered).toEqual(["dog_bed_tell"]);
  });
});

describe("the clue-graph search outcome and mock", () => {
  const graph = greenhouse();

  it("knows what a plain or a named search finds, and lets the narrator judge loose words", () => {
    const start = replay(graph, []);
    expect(searchOutcome(graph, start, null)).toEqual({
      kind: "known",
      spot: null,
      finds: { id: "clue_boot_prints", text: graph.clues.clue_boot_prints.fact },
    });
    expect(searchOutcome(graph, start, "the toppled bench")).toMatchObject({ kind: "known", spot: "the toppled bench" });
    const loose = searchOutcome(graph, start, "the busted glass");
    expect(loose.kind === "judge" && loose.candidates.map((candidate) => candidate.spot)).toEqual([
      null,
      "the broken side window",
      "the smashed pumpkin",
      "the toppled bench",
      "the water butt by the door",
    ]);
    const searched = applyEvent(graph, start, { type: "search" }).play;
    expect(searchOutcome(graph, searched, null)).toEqual({ kind: "known", spot: null, finds: null });
  });

  it("finds nothing at a hidden spot named before its pointer, and never names it to the narrator", () => {
    const hidden = greenhouse();
    hidden.locations.greenhouse.spots[3].revealed_by = "react_toby_pocket";
    const start = replay(hidden, []);
    expect(resolveGraphSearchWords(hidden, start, "the water butt")).toEqual({
      outcome: { kind: "known", spot: null, finds: null },
      spot: "the water butt by the door",
    });
    const context = buildGraphSearchContext(hidden, start, "the water butt");
    expect(context.visible_spots).not.toContain("the water butt by the door");
    expect(JSON.stringify(context)).not.toContain("by the door");
  });

  it("lets a hidden spot win the words only by fitting them strictly better than every visible one", () => {
    const shelves = greenhouse();
    shelves.locations.greenhouse.spots = [
      { name: "the bottom shelf", revealed_by: "react_toby_pocket" },
      { name: "the top shelf" },
    ];
    shelves.clues.clue_snapped_bench.source = { location: "greenhouse", spot: "the top shelf" };
    shelves.clues.clue_glass_outside.source = { location: "greenhouse", spot: "the bottom shelf" };
    for (const id of ["clue_welly_prints", "clue_key_in_water_butt"]) shelves.clues[id].source = { location: "workshop", spot: "the cluttered tool bench" };
    const start = replay(shelves, []);
    expect(namedSpot(shelves, start, "the shelf")).toBe("the top shelf");
    expect(namedSpot(shelves, start, "the bottom shelf")).toBe("the bottom shelf");
    expect(searchOutcome(shelves, start, "the shelf")).toMatchObject({ kind: "known", spot: "the top shelf" });
  });

  it("answers a known outcome as given, finds nothing on a judged one, and nothing for gibberish", () => {
    const start = replay(graph, []);
    const known = parseGraphSearchOutput(mockGraphSearch(buildGraphSearchContext(graph, start, "the smashed pumpkin")));
    expect(known).toMatchObject({ revealed_clue_id: "clue_welly_prints", input_understood: true });
    const empty = parseGraphSearchOutput(mockGraphSearch(buildGraphSearchContext(graph, start, "the busted glass")));
    expect(empty).toMatchObject({ revealed_clue_id: null, notebook: [] });
    expect(empty.narration).toContain("and step back.");
    expect(parseGraphSearchOutput(mockGraphSearch(buildGraphSearchContext(graph, start, "xzqv")))).toMatchObject({
      input_understood: false,
      costs_turn: false,
    });
  });
});

describe("the clue-graph prompts", () => {
  const graph = greenhouse();
  const blueprint = buildClueGraphWorld(graph);
  const talking = { mode: "talk" as const, current_location_id: "thorne_garden", current_talk_character_id: "thorne", action_count: 9 };
  const met = history([
    { type: "move", location: "thorne_garden" },
    { type: "talk", character: "thorne" },
  ]);
  const accusing = { ...talking, mode: "accuse" as const, current_talk_character_id: null };

  it.each([
    ["graph_talk.greeting", { role: "graph_talk", character_id: "thorne", player_input: null, conversation_history: met.slice(0, 1) }],
    ["graph_talk.line", { role: "graph_talk", character_id: "thorne", player_input: "Whose boot prints are these?", conversation_history: met }],
    ["graph_search.known", { role: "graph_search", search_query: "the ladder", conversation_history: met }],
    ["graph_search.judge", { role: "graph_search", search_query: "the muddy bits", conversation_history: met }],
    ["graph_judge", { role: "graph_judge", session: accusing, player_input: "It was Toby.", conversation_history: met }],
    ["graph_ending.lose", { role: "graph_ending", session: accusing, player_input: "It was Mr. Thorne.", outcome: "lose", cited: [], conversation_history: met }],
    ["graph_case_question", { role: "graph_case_question", session: { ...accusing, mode: "ended" }, player_input: "Why did Toby fake the break-in?", conversation_history: met }],
  ] as const)("%s is as recorded", async (name, input) => {
    const request = await buildRoleRequest({
      game_id: "case",
      blueprint,
      reading_age: 10,
      session: talking,
      location_id: "thorne_garden",
      ...input,
    } as Parameters<typeof buildRoleRequest>[0]);
    expect(request.prompt).not.toMatch(/\{\{\s*\w+\s*\}\}/);
    await expect(request.prompt).toMatchFileSnapshot(`snapshots/narrator/${name}.prompt.txt`);
    await expect(JSON.stringify(request.context, null, 2)).toMatchFileSnapshot(`snapshots/narrator/${name}.context.json`);
  });
});

describe("what a clue-graph narrator is handed", () => {
  const graph = greenhouse();
  const atThorne: ClueGraphEvent[] = [{ type: "move", location: "thorne_garden" }];
  const metThorne: ClueGraphEvent[] = [...atThorne, { type: "talk", character: "thorne" }];

  it("carries the account, wants and common knowledge on every talk: a clue as its fact until held, a gated one marked secret until out, with the cover story it takes back", () => {
    const thorne = graph.characters.thorne;
    const greeting = buildGraphTalkContext(graph, replay(graph, atThorne), "thorne", true);
    expect(greeting.character.wants).toEqual(thorne.wants);
    expect(greeting.common_knowledge).toEqual(graph.common_knowledge);
    expect(greeting.character.account).toEqual([
      { at: "Thursday 16:30", clue: "thorne_ladder_thursday", text: graph.clues.thorne_ladder_thursday.fact, secret: true },
      { at: "Friday 16:00", clue: "clue_thorne_measured", text: graph.clues.clue_thorne_measured.fact, secret: true },
      { at: "18:30", text: "Mr. Thorne takes Goliath to the town fair for the weigh-in." },
      { at: "19:00", until: "23:00", clue: "thorne_alibi", text: graph.clues.thorne_alibi.fact },
      { at: "21:00", clue: "clue_thorne_mia_cake", text: graph.clues.clue_thorne_mia_cake.fact },
      { at: "Saturday 08:00", text: "Mr. Thorne hears that Bertha has been smashed, and that people are blaming him." },
    ]);
    // The lie a secret takes back is the cover story for its time once he has said it: never before, as first words not yet said.
    const cover = (events: ClueGraphEvent[]) => buildGraphTalkContext(graph, replay(graph, events), "thorne", false).character.account[1].says_instead;
    expect(greeting.character.account[1].says_instead).toBeUndefined();
    expect(cover(metThorne)).toHaveLength(1);
    expect(cover(metThorne)![0]).toContain("never set foot in the school garden");
    // A lie still gated is no cover story: it is a secret of its own.
    const gated = structuredClone(graph);
    (gated.clues.thorne_never_set_foot as { reached: unknown }).reached = { by: "gated", gate: { line: { text: "pressing him on the garden" } } };
    expect(buildGraphTalkContext(gated, replay(gated, atThorne), "thorne", false).character.account[1].says_instead).toBeUndefined();
    // Once out, a clue reads as the notebook line it was saved with, and is no longer secret.
    const measured = replay(graph, [...metThorne, { type: "line", character: "thorne", opened: ["clue_thorne_measured"], notebook: { clue_thorne_measured: "Mr. Thorne says he measured Bertha." } }]);
    const later = buildGraphTalkContext(graph, measured, "thorne", false);
    expect(later.character.account[1]).toEqual({ at: "Friday 16:00", clue: "clue_thorne_measured", text: "Mr. Thorne says he measured Bertha." });
    expect(later.character.account[0].secret).toBe(true);
    expect(later.common_knowledge).toEqual(graph.common_knowledge);
  });

  it("carries an entry's until, for a clue or plain text", () => {
    const lasting = structuredClone(graph);
    lasting.characters.thorne.account[2].until = "19:00";
    lasting.characters.thorne.account[3].until = "20:00";
    const account = buildGraphTalkContext(lasting, replay(lasting, atThorne), "thorne", true).character.account;
    expect(account[2]).toEqual({ at: "18:30", until: "19:00", text: "Mr. Thorne takes Goliath to the town fair for the weigh-in." });
    expect(account[3]).toEqual({ at: "19:00", until: "20:00", clue: "thorne_alibi", text: graph.clues.thorne_alibi.fact });
  });

  it("marks a tell in the account secret while the statement it is seen with is secret", () => {
    const told = structuredClone(graph);
    told.clues.react_thorne_ladder = {
      kind: "tell",
      fact: "Mr. Thorne rubs a ladder mark on his trousers.",
      source: { character: "thorne" },
      reached: { by: "seen", with: "clue_thorne_measured" },
    };
    told.characters.thorne.account.splice(2, 0, { at: "Friday 16:05", clue: "react_thorne_ladder" });
    const entry = (events: ClueGraphEvent[]) =>
      buildGraphTalkContext(told, replay(told, events), "thorne", false).character.account.find((line) => line.clue === "react_thorne_ladder");
    expect(entry(metThorne)?.secret).toBe(true);
    const out = [...metThorne, { type: "line" as const, character: "thorne", opened: ["clue_thorne_measured"], notebook: { clue_thorne_measured: "Mr. Thorne says he measured Bertha." } }];
    expect(entry(out)?.secret).toBeUndefined();
  });

  it("carries how a character looks on the first meeting only", () => {
    expect(buildGraphTalkContext(graph, replay(graph, atThorne), "thorne", true).character.appearance).toEqual(
      graph.characters.thorne.appearance,
    );
    expect(buildGraphTalkContext(graph, replay(graph, metThorne), "thorne", false).character.appearance).toBeUndefined();
    const again = replay(graph, [...metThorne, { type: "move", location: "greenhouse" }, { type: "move", location: "thorne_garden" }]);
    expect(buildGraphTalkContext(graph, again, "thorne", true).character.appearance).toBeUndefined();
  });

  it("names the hidden spot a pointer clue shows, in talk and in search", () => {
    const pointing = structuredClone(graph);
    pointing.locations.greenhouse.spots[3].revealed_by = "react_toby_pocket";
    pointing.locations.potting_shed.spots[1].revealed_by = "clue_welly_prints";
    const spot = { spot: "the water butt by the door", location: "The Greenhouse" };
    const met = replay(pointing, [{ type: "move", location: "potting_shed" }, { type: "talk", character: "toby" }]);
    const answer = buildGraphTalkContext(pointing, met, "toby", false).state.answers_if_asked.find((entry) => entry.id === "toby_no_key")!;
    expect(answer.with).toEqual([{ id: "react_toby_pocket", does: pointing.clues.react_toby_pocket.fact, names_spot: spot }]);
    const search = buildGraphSearchContext(pointing, replay(pointing, []), "the smashed pumpkin");
    expect(search.outcome).toMatchObject({
      kind: "known",
      finds: { id: "clue_welly_prints", names_spot: { spot: "the row of key hooks", location: "The Potting Shed" } },
    });
    // A clue that points at nothing names no spot.
    expect(buildGraphSearchContext(graph, replay(graph, []), "the smashed pumpkin").outcome).not.toMatchObject({
      finds: { names_spot: expect.anything() },
    });
  });

  it("never carries a gated clue's fact but as its own character's secret, a clue another secret names to show, or a secret account entry", () => {
    // Its own character's narrator holds every secret's fact, to say when it opens, and another character's
    // secret may name it as a clue to show. Its own character's account holds it, marked secret.
    const gated = Object.keys(graph.clues).filter((id) => {
      const clue = graph.clues[id];
      return clue.kind === "statement" && clue.reached.by === "gated";
    });
    const plays: ClueGraphEvent[][] = [[]];
    for (const [character, person] of Object.entries(graph.characters))
      plays.push([...plays.at(-1)!, { type: "move", location: person.location }, { type: "talk", character }]);
    // A show names clues directly, in a group, or as the parts of a named inference.
    const unnamed = (show: OpenerShow): OpenerShow => ({
      ...show,
      clues: show.clues.map((clue) => {
        if ("inference" in clue) return { ...clue, from: unnamed(clue.from) };
        if ("match" in clue) return unnamed(clue);
        return gated.includes(clue.id) ? { ...clue, text: "" } : clue;
      }),
    });
    for (const events of plays) {
      const play = replay(graph, events);
      const contexts = [
        ...Object.keys(graph.characters).flatMap((character) =>
          [buildGraphTalkContext(graph, play, character, true), buildGraphTalkContext(graph, play, character, false)].map((context) => {
            for (const entry of context.character.account)
              if (entry.clue !== undefined && gated.includes(entry.clue) && !play.held.includes(entry.clue))
                expect(entry.secret, entry.clue).toBe(true);
            // A secret's own words, its chain's and what it takes back are its character's.
            // A gated clue another secret names to show is the one other place its fact may be.
            const secrets = context.state.secrets.map((secret) => {
              const { show } = secret.plainly_opens_on;
              const shown = show ? { show: unnamed(show) } : {};
              return { ...secret, says: "", brings_out: [], takes_back: [], plainly_opens_on: { ...secret.plainly_opens_on, ...shown } };
            });
            return { ...context, character: { ...context.character, account: [] }, state: { ...context.state, secrets } };
          }),
        ),
        ...Object.keys(graph.locations).map((location) => buildGraphSearchContext(graph, { ...play, at: location }, null)),
      ].map((context) => JSON.stringify(context));
      for (const id of gated) {
        if (play.held.includes(id)) continue;
        for (const context of contexts) expect(context, `${events.length} events: ${id}`).not.toContain(graph.clues[id].fact);
      }
    }
    // A greeting carries no secret at all.
    for (const character of Object.keys(graph.characters)) {
      const greeting = JSON.stringify(buildGraphTalkContext(graph, replay(graph, []), character, true).state);
      for (const id of gated) expect(greeting).not.toContain(graph.clues[id].fact);
    }
  });
});
