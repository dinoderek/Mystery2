import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { validateClueGraph } from "../../../packages/shared/src/clue-graph-validator.ts";
import { replay, type ClueGraphPlay } from "../../../packages/game-engine/src/clue-graph/play.ts";
import {
  resolveGraphSearchWords,
  spotsToSearchLine,
} from "../../../packages/game-engine/src/clue-graph/narrator-context.ts";

// The plain searches of a played game (The Missing Blue Rosette, 2026-12-03)
// named no spot, and the player never learned the judges' table, which held
// the paw print, was one to search.
const graph = validateClueGraph(JSON.parse(fs.readFileSync("blueprints/clue-graph/missing-blue-rosette.json", "utf8")));

const at = (location: string): ClueGraphPlay => replay(graph, [{ type: "move", location }]);
const holding = (play: ClueGraphPlay, clue: string): ClueGraphPlay => ({ ...play, held: [...play.held, clue] });

describe("the spots a search lists", () => {
  it("names every visible spot after a plain search of a room with no clue in it", () => {
    expect(spotsToSearchLine(graph, at("marquee"), undefined)).toBe(
      "You could search the judges' table, the judges' bun plate or the prize table.",
    );
    expect(spotsToSearchLine(graph, at("tea_stall"), undefined)).toBe(
      "You could search the order book or the cake tin.",
    );
  });

  it("names the spots after words that name none, but not after a search of a spot", () => {
    const marquee = at("marquee");
    expect(resolveGraphSearchWords(graph, marquee, "canvas").spot).toBeNull();
    expect(spotsToSearchLine(graph, marquee, "")).toContain("the judges' table");
    expect(spotsToSearchLine(graph, marquee, "the prize table")).toBeNull();
  });

  it("keeps a hidden spot out until its pointer is held", () => {
    const tent = at("washing_tent");
    expect(spotsToSearchLine(graph, tent, undefined)).toBe(
      "You could search the mud puddle by the tent door or the towel rack.",
    );
    expect(spotsToSearchLine(graph, tent, "Biscuit's red dog bag")).not.toContain("dog bag");
    expect(spotsToSearchLine(graph, holding(tent, "okafor_saw_blue"), undefined)).toContain(
      "or Biscuit's red dog bag.",
    );
  });

  it("lists each spot by a name that searching it accepts", () => {
    for (const location of Object.keys(graph.locations)) {
      const play = holding(at(location), "okafor_saw_blue");
      for (const spot of graph.locations[location].spots)
        expect(resolveGraphSearchWords(graph, play, spot.name).spot).toBe(spot.name);
    }
  });
});
