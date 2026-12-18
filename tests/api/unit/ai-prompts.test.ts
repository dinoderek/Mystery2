import { describe, expect, it } from "vitest";
import type { AIPromptKey } from "../../../packages/game-engine/src/ai-contracts.ts";
import {
  buildAgeGuidance,
  buildGameMovePrompt,
  buildGameStartPrompt,
  buildStyleGuidance,
  loadPromptTemplate,
  renderPrompt,
} from "../../../packages/game-engine/src/ai-prompts.ts";

/** The roles that narrate. */
const ROLES: readonly AIPromptKey[] = [
  "talk_end",
  "accusation_start",
  "graph_talk",
  "graph_search",
  "graph_judge",
  "graph_ending",
];

const wordTarget = (s: string) => Number(s.match(/aim for about (\d+) words/)?.[1] ?? 0);

describe("ai-prompts", () => {
  it("loadPromptTemplate injects age-band and style guidance for every role (cannot be forgotten)", async () => {
    for (const role of ROLES) {
      // The loader fills {{age_guidance}} and {{style_guidance}} itself —
      // callers never pass them.
      const template = await loadPromptTemplate(role, 10);
      expect(template).toContain("10 years old");
      expect(template).toContain("Length never outranks it.");
      // Talk states its own style, after who the character is.
      expect(template).toContain(role === "graph_talk" ? "## On the page" : "Narration style");
      expect(template).not.toContain("{{age_guidance}}");
      expect(template).not.toContain("{{style_guidance}}");

      // Rendering the remaining variables must not reintroduce a blank slot.
      const rendered = renderPrompt(template, {
        character_name: "Alice",
        location_name: "Kitchen",
        player_input: "Where were you?",
      });
      expect(rendered).toContain("10 years old");
    }
  });

  it("puts the limits on invented details in each narration prompt", async () => {
    for (const role of ROLES) {
      const template = await loadPromptTemplate(role, 10);
      expect(template).toContain("Choose pronouns from each character's sex, never by guessing.");
      expect(template).toContain("What earlier narration established stays");
      if (role === "graph_talk") {
        // Talk draws the limit by one test, and plays everything else freely.
        expect(template).toContain("would a detective write it down?");
        expect(template).toContain("Keep it harmless and timeless.");
        expect(template).toContain("never anything about a thing or place a clue names: those stay exactly as given.");
      } else if (role === "graph_search") {
        // Search keeps what it makes up as lore, so it may add harmless things.
        expect(template).toContain("Nothing you add contradicts what you are given, looks like evidence or plays a part in the mystery");
        expect(template).toContain("who, when and where are never made up");
        expect(template).toContain("harmless things");
        expect(template).toContain("A person or thing the case names stays as given and as lore already told it");
      } else {
        // A role that keeps no lore could not tell an invented object the same way again.
        expect(template).toContain("Nothing you add looks like evidence or bears on who, when or where: no marks, objects to examine");
        expect(template).not.toContain("harmless things");
        expect(template).not.toContain("A person or thing the case names stays as given and as lore already told it");
      }
    }
    const arrival = buildGameMovePrompt({
      reading_age: 10,
      destination_name: "The Greenhouse",
      has_visited_before: false,
      destination_characters_json: "[]",
      destination_facts: ["Glass walls."],
    });
    expect(arrival).toContain("no marks, objects to examine");
    expect(arrival).not.toContain("harmless things");
  });

  it("tells the judge, the ending and the questions after it that only the narrator speaks, and every other role keeps the dialogue rule", async () => {
    const dialogue = "Characters always speak in direct first-person dialogue";
    const narratorOnly = "No one speaks in this scene but you, the narrator";
    for (const role of ["graph_judge", "graph_ending", "graph_case_question"] as const) {
      const template = await loadPromptTemplate(role, 7);
      expect(template).toContain(narratorOnly);
      expect(template).not.toContain(dialogue);
      expect(template).toContain("## What you may make up");
    }
    // Only an answer about the case may tell what a character said, as they said it.
    expect(await loadPromptTemplate("graph_case_question", 7)).toContain("What a character said may be quoted");
    for (const role of ["graph_judge", "graph_ending"] as const) {
      expect(await loadPromptTemplate(role, 7)).not.toContain("What a character said");
    }
    for (const role of ["graph_search", "accusation_start", "talk_end"] as const) {
      const template = await loadPromptTemplate(role, 7);
      expect(template).toContain(dialogue);
      expect(template).not.toContain(narratorOnly);
    }
    const talk = await loadPromptTemplate("graph_talk", 7);
    expect(talk).toContain("speaks in the first person, in quotation marks");
    expect(talk).not.toContain(narratorOnly);
  });

  it("builds the style guidance with a role's own voice in place of the dialogue line", () => {
    const standard = buildStyleGuidance();
    expect(standard).toContain("Characters always speak in direct first-person dialogue");
    const voiced = buildStyleGuidance("- Only the narrator speaks.");
    expect(voiced).toContain("- Only the narrator speaks.");
    expect(voiced).not.toContain("Characters always speak in direct first-person dialogue");
    expect(voiced).toContain("## What you may make up");
  });

  it("has every narrating role say what its turn must say before it minds the length", async () => {
    for (const role of ROLES) {
      const template = await loadPromptTemplate(role, 11);
      const contentFirst = template.indexOf("Length: first say everything");
      expect(contentFirst, role).toBeGreaterThanOrEqual(0);
      expect(template, role).toContain("Length never outranks it.");
      expect(contentFirst, role).toBeLessThan(template.indexOf("aim for about"));
      expect(template, role).not.toContain("Prefer shorter");
    }
  });

  it("names a greeting's appearance and first words as what it must say, however short its budget", async () => {
    const greeting = await loadPromptTemplate("graph_talk", 11, { interaction: "talk_greeting" });
    expect(greeting).toContain('must say, in full: how they look, on a first meeting, and every says_first entry with its "with"');
    expect(greeting).toContain("aim for about 20 words of your own");
    expect(greeting).toContain("is said in full in the narration, every name, time, place and object of its fact, however few words");
    const line = await loadPromptTemplate("graph_talk", 11);
    expect(line).toContain("everything this line opens or answers");
    const found = await loadPromptTemplate("graph_search", 11, { interaction: "search_find" });
    expect(found).toContain("must say, in full: all of the found clue's fact");
    const ending = await loadPromptTemplate("graph_ending", 11);
    expect(ending).toContain("each clue in showed_it");
  });

  it("states both search budgets when the outcome is the model's to judge", async () => {
    const judged = await loadPromptTemplate("graph_search", 10);

    // The model decides the outcome, so both budgets must be in the prompt.
    expect(judged).toContain("if you reveal a clue, aim for about 35 words");
    expect(judged).toContain("if you reveal nothing, aim for about 20 words");

    // A known outcome picks one budget.
    const found = await loadPromptTemplate("graph_search", 10, { interaction: "search_find" });
    expect(found).toContain("aim for about 35 words");
    expect(found).not.toContain("if you reveal nothing");
    const empty = await loadPromptTemplate("graph_search", 10, { interaction: "search_empty" });
    expect(empty).toContain("making its outcome clear through the action");
    expect(wordTarget(found)).toBeGreaterThan(wordTarget(empty));
  });

  it("has the accusation scene ask its question in the narration", async () => {
    // The player sees only the narration, so the question belongs there.
    const template = await loadPromptTemplate("accusation_start", 10);
    expect(template).toContain("one short, direct question");
    expect(template).not.toContain("follow_up_prompt");
  });

  it("differentiates length guidance by interaction (verdict longer than farewell)", () => {
    const verdict = buildAgeGuidance("graph_ending", 10);
    const farewell = buildAgeGuidance("talk_end", 10);
    expect(wordTarget(verdict)).toBeGreaterThan(wordTarget(farewell));
  });

  it("keeps the investigator where they stand when a talk ends", async () => {
    const vars = { character_name: "Ruby", location_name: "the Tea House" };
    const talkEnd = renderPrompt(await loadPromptTemplate("talk_end", 7), vars);

    expect(talkEnd).toContain("Close the active conversation with Ruby in the Tea House.");
    expect(talkEnd).toContain("still in the Tea House");
    expect(talkEnd).toContain("Ending a talk moves nobody:\n  no stepping in, out, back, away or outside");
    expect(talkEnd).not.toContain("returns to exploration");
  });

  it("builds a game-start prompt with reading age and every opening fact", () => {
    const prompt = buildGameStartPrompt({
      reading_age: 8,
      facts: ["Someone stole the cake.", "The baker was out at noon."],
    });

    expect(prompt).toContain("8 years old");
    expect(prompt).toContain("Narration style");
    expect(prompt).toContain("Tell every fact below in your own words; leave none out.");
    expect(prompt).toContain("Opening facts:\n- Someone stole the cake.\n- The baker was out at noon.");
  });

  it("has the opening and an arrival say their facts in full before they mind the length", () => {
    const opening = buildGameStartPrompt({ reading_age: 8, facts: ["Someone stole the cake."] });
    const arrival = buildGameMovePrompt({
      reading_age: 8,
      destination_name: "Kitchen",
      destination_facts: ["A messy kitchen."],
      has_visited_before: false,
      destination_characters_json: "[]",
    });
    for (const [prompt, mustSay] of [
      [opening, "every opening fact below"],
      [arrival, "every fact about the place, each person here and how they look, and the searchable areas"],
    ]) {
      const first = prompt.indexOf(`Length: first say everything this turn must say, in full: ${mustSay}.`);
      expect(first).toBeGreaterThanOrEqual(0);
      expect(first).toBeLessThan(prompt.indexOf("aim for about"));
    }
  });

  it("builds a revisit-aware move prompt", () => {
    const prompt = buildGameMovePrompt({
      reading_age: 9,
      destination_name: "Kitchen",
      destination_facts: ["A messy kitchen."],
      has_visited_before: true,
      last_arrival_narration: "You step into the messy kitchen.",
      destination_characters_json: '[{"first_name":"Alice","sex":"female","appearance":"red hair"}]',
    });

    expect(prompt).toContain("9 years old");
    expect(prompt).toContain("acknowledge the return visit");
    expect(prompt).toContain("Describe the player arriving at Kitchen.");
    expect(prompt).toContain("Facts about the place:\n- A messy kitchen.");
    expect(prompt).toContain("Characters at destination");
    expect(prompt).toContain('"first_name":"Alice"');
    expect(prompt).toContain('"sex":"female"');
    expect(prompt).toContain("Narration style");
    // Characters are present, so the arrival plays them as authored. The rules
    // name only fields the pack carries: no private field is listed to forbid it.
    expect(prompt).toContain("from their appearance and personality");
    expect(prompt).not.toContain("initial_attitude_towards_investigator");
    expect(prompt).toContain("has not asked them anything yet");
    const rules = prompt.slice(prompt.indexOf("## Characters present")).split("\nFacts about the place:")[0];
    for (const field of ["motive", "actual_actions", "stated_alibi", "flavor_knowledge", "background", "clue", "manner", "tells"]) {
      expect(rules).not.toContain(field);
    }
    expect(prompt).toContain('Last arrival here: "You step into the messy kitchen."');
    expect(prompt).toContain("about 52 words"); // ambience@9
  });

  it("leaves the character rules out of an arrival with nobody there", () => {
    const move = buildGameMovePrompt({
      reading_age: 9,
      destination_name: "Kitchen",
      destination_facts: ["A messy kitchen."],
      has_visited_before: false,
      destination_characters_json: "[]",
    });
    expect(move).toContain("Narration style");
    expect(move).toContain("arriving here for the first time");
    expect(move).not.toContain("## Characters present");
    expect(move).not.toContain("Last arrival here");
  });

  it("lists the searchable areas an arrival may advertise", () => {
    const move = buildGameMovePrompt({
      reading_age: 9,
      destination_name: "Kitchen",
      destination_facts: ["A messy kitchen."],
      has_visited_before: false,
      destination_characters_json: "[]",
      destination_sub_locations_json: '[{"name":"the pantry shelf"}]',
    });
    expect(move).toContain('Searchable areas at this location: [{"name":"the pantry shelf"}]');
  });
});
