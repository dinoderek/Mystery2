// The difficulty levers (`packages/shared/src/clue-graph-difficulty.ts`) and
// `./dev eval difficulty`, which prints them for the committed cases with no model.
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { COMMANDS } from "../../../evaluation/commands.ts";
import { runEval } from "../../../evaluation/core/dispatch.ts";
import { bandOf, measureDifficulty } from "../../../packages/shared/src/clue-graph-difficulty.ts";
import { validateClueGraph } from "../../../packages/shared/src/clue-graph-validator.ts";
import type { ClueGraphCase } from "../../../packages/shared/src/clue-graph-schema.ts";

const ROOT = process.cwd();
const load = (id: string): ClueGraphCase =>
  validateClueGraph(JSON.parse(fs.readFileSync(path.join(ROOT, "blueprints", "clue-graph", `${id}.json`), "utf8")));

async function difficulty(args: string[] = []): Promise<{ code: number; lines: string[] }> {
  const lines: string[] = [];
  const code = await runEval(["difficulty", ...args], { root: ROOT, out: (text) => lines.push(text), err: (text) => lines.push(text), env: {} }, COMMANDS);
  return { code, lines: lines.filter((line) => !line.startsWith("[")) };
}

describe("a difficulty band", () => {
  it.each<[number, number, number, string]>([
    [0, 0, 1, "easy"],
    [0, 0, 3, "easy"],
    [1, 0, 1, "medium"],
    [0, 1, 3, "medium"],
    [1, 1, 2, "medium"],
    [2, 0, 3, "hard"],
    [1, 1, 3, "hard"],
    [0, 2, 4, "hard"],
  ])("with %i barriers, %i lies and depth %i is %s", (barriers, lies, depth, band) => {
    expect(bandOf(barriers, lies, depth)).toBe(band);
  });
});

describe("the difficulty levers", () => {
  it("count neither the decisive fact's own spot nor a barrier after it", () => {
    // The 4-turn route, with Leo hiding the crown not decisive: the crown behind the paper dragon is its one barrier.
    const plain = () => {
      const graph = load("dragon-crown");
      delete graph.conclusions.leo_hid_crown.decisive;
      return graph;
    };
    expect(measureDifficulty(plain())!.routes.map((route) => [route.band, route.barriers])).toEqual([["medium", 1]]);
    for (const decisive of ["clue_crown_behind_dragon", "clue_pike_saw_bundle"]) {
      const graph = plain();
      graph.clues[decisive].decisive = true;
      expect(measureDifficulty(graph)!.routes.map((route) => [route.band, route.barriers]), decisive).toEqual([["easy", 0]]);
    }
  });

  it("count the clues a decisive conclusion names as its own, as for a decisive clue", () => {
    // The same fact, drawn as a conclusion: Leo hid the crown behind the dragon.
    const graph = load("dragon-crown");
    expect(graph.conclusions.leo_hid_crown).toMatchObject({
      rule: { all: ["clue_crown_behind_dragon", "clue_pike_saw_bundle"] },
      decisive: true,
    });
    expect((graph.conclusions.culprit_leo.rule as { any: unknown[] }).any[0]).toEqual({ all: ["leo_hid_crown"] });
    const routes = measureDifficulty(graph)!.routes;
    expect(routes.map((route) => [route.band, route.barriers, route.lies])).toEqual([["easy", 0, 0]]);
  });

  it("count a lie caught on the way to the decisive fact, so that route is medium", () => {
    // The route through Leo's admission needs the confession; led by his sparkling trousers instead, it does not.
    const graph = load("dragon-crown");
    const route = graph.conclusions.culprit_leo.rule as { any: { all: string[] }[] };
    route.any[1].all = route.any[1].all.map((id) => (id === "leo_admits_hall" ? "react_leo_seat" : id));
    graph.clues.clue_script_cards.decisive = true;
    expect(measureDifficulty(graph)!.routes[1]).toMatchObject({ band: "medium", barriers: 0, lies: 1 });
  });

  it("are printed for every committed case, each route's and the case's band, the easiest route's", async () => {
    const { code, lines } = await difficulty();
    expect(code).toBe(0);
    expect(lines).toEqual([
      "dog-show-rosette: easy; fewest on any route: barriers 0, lies 0, depth 2",
      "  easy   barriers 0, lies 0, depth 2, 5 turns: ev_paw_print, priya_pepper_paw, marsh_laid_rosette",
      "  easy   barriers 0, lies 0, depth 2, 4 turns: ev_paw_print, priya_pepper_paw, ev_rosette_in_basket",
      "dragon-crown: easy; fewest on any route: barriers 0, lies 0, depth 2",
      "  easy   barriers 0, lies 0, depth 2, 4 turns: clue_crown_behind_dragon, clue_pike_saw_bundle",
      "greenhouse-prizewinner: easy; fewest on any route: barriers 0, lies 0, depth 2",
      "  easy   barriers 0, lies 0, depth 2, 6 turns: clue_welly_prints, hale_club_wellies, clue_dobbs_crash_time, clue_thorne_mia_cake",
      "  easy   barriers 0, lies 0, depth 2, 8 turns: clue_glass_outside, clue_key_in_water_butt, clue_spare_key_book, clue_hale_key_last_seen, clue_dobbs_crash_time, clue_thorne_mia_cake",
      "midnight-train: medium; fewest on any route: barriers 0, lies 0, depth 1",
      "  medium barriers 1, lies 0, depth 1, 6 turns: ev_egg, tell_oscar_sock, okafor_glow, ev_torch_basket",
      "  medium barriers 1, lies 1, depth 1, 4 turns: ev_egg, tell_oscar_sock, okafor_glow, oscar_lost_torch",
      "  medium barriers 0, lies 2, depth 2, 5 turns: oscar_with_jack, jack_corridor, jack_admits, ev_case_wool, tell_oscar_sock",
      "missing-blue-rosette: easy; fewest on any route: barriers 0, lies 0, depth 1",
      "  medium barriers 1, lies 0, depth 1, 4 turns: clue_paw_print, okafor_saw_blue, clue_rosette_in_bag",
      "  easy   barriers 0, lies 0, depth 2, 6 turns: clue_paw_print, clue_puddle, okafor_biscuit_mud, dove_rosette_at_tea, dove_oliver_helped",
      "missing-rum-baba: easy; fewest on any route: barriers 0, lies 0, depth 2",
      "  easy   barriers 0, lies 0, depth 2, 6 turns: nonna_saw_baba, liner_in_coat, fridge_liner_fragment, nonna_clean_bed, nonna_view, bed_mess",
      "mock-case: easy; fewest on any route: barriers 0, lies 0, depth 1",
      "  easy   barriers 0, lies 0, depth 2, 4 turns: clue_jar, clue_score_sheet",
      "  easy   barriers 0, lies 0, depth 1, 5 turns: clue_apron, clue_crumbs",
      "the-stopped-clock: medium; fewest on any route: barriers 0, lies 1, depth 3",
      "  medium barriers 0, lies 1, depth 3, 10 turns: key_in_willow, reed_sam_willow, okafor_admits_sam_out, clock_weight, bramble_clock_six, okafor_hobbs_bun",
      "  hard   barriers 0, lies 2, depth 3, 8 turns: key_hook_flour, okafor_admits_sam_out, clock_weight, bramble_clock_six, hobbs_admits_bun, okafor_hobbs_bun",
      "  medium barriers 0, lies 1, depth 3, 11 turns: star_prints, sam_trainers, sam_route, pike_sam_late, clock_weight, bramble_clock_six, okafor_hobbs_bun",
    ]);
  });

  it("are printed for the cases named, and refuse a file that is not a valid case", async () => {
    const { code, lines } = await difficulty(["blueprints/clue-graph/mock-case.json"]);
    expect(code).toBe(0);
    expect(lines[0]).toMatch(/^mock-case: easy; /);
    const old = await difficulty(["evaluation/core/judge-versions.json"]);
    expect(old.code).not.toBe(0);
    expect(old.lines.join("\n")).toContain("is not a valid case");
  });
});
