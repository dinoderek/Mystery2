// The clue-graph/4 to clue-graph/5 migration (`scripts/migrate-clue-graph-5.mjs`):
// the turn budget goes, nothing else changes, and a second run changes nothing.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { culpritRoutes } from "../../../packages/shared/src/clue-graph-story.ts";
import { validateClueGraph } from "../../../packages/shared/src/clue-graph-validator.ts";
import type { ClueGraphCase } from "../../../packages/shared/src/clue-graph-schema.ts";
import { migrateBreakEntry, migrateCase, migrateGame } from "../../../scripts/migrate-clue-graph-5.mjs";

const CASES = path.join("blueprints", "clue-graph");
const GAMES = path.join("evaluation", "judges", "breaks", "games");
const BREAKS = path.join("evaluation", "blueprint", "breaks");
const readJson = (file: string) => JSON.parse(fs.readFileSync(file, "utf8"));
const jsonIn = (dir: string) => fs.readdirSync(dir).filter((name) => name.endsWith(".json")).map((name) => path.join(dir, name));

/** A case as clue-graph/4 held it: the same, with a turn budget and, given one, its size override. */
function asFormat4(graph: ClueGraphCase, budget: number, override?: { min: number; max: number }): Record<string, unknown> {
  const old = structuredClone(graph) as unknown as { format: string; metadata: Record<string, unknown> };
  old.format = "clue-graph/4";
  old.metadata.time_budget = budget;
  if (override) old.metadata.size_overrides = { ...(old.metadata.size_overrides as object), time_budget: override };
  return old;
}

describe("the clue-graph/4 migration", () => {
  it("drops the turn budget and its size override, and an override left empty", () => {
    const old = {
      format: "clue-graph/4",
      metadata: { id: "x", time_budget: 32, size: "large", size_overrides: { time_budget: { min: 32, max: 32 } } },
      clues: { a: { kind: "evidence" } },
    };
    expect(migrateCase(old)).toEqual({ format: "clue-graph/5", metadata: { id: "x", size: "large" }, clues: { a: { kind: "evidence" } } });
    expect(old.metadata.time_budget).toBe(32);
    const kept = { format: "clue-graph/4", metadata: { time_budget: 20, size_overrides: { clues: { min: 9, max: 9 }, time_budget: { min: 20, max: 20 } } } };
    expect(migrateCase(kept)).toEqual({ format: "clue-graph/5", metadata: { size_overrides: { clues: { min: 9, max: 9 } } } });
    expect(() => migrateCase({ format: "clue-graph/3" })).toThrow('Not a clue-graph/4 case: format "clue-graph/3"');
  });

  it("gives every case its committed form, with the routes it had, and leaves it alone the second time", () => {
    // Each case's culprit routes in turns, as committed: the migration changed
    // none. Since, the mock case's pantry shelf is hidden behind the crumbs, a
    // turn more on two routes, and the stopped clock's routes, now through
    // conclusions, take the same turns in another order. Dragon-crown's
    // second route clears Nina on Mr. Pike alone, a turn less, and the
    // greenhouse welly-print route asks Ms. Hale about the wellies, a turn more.
    const routes: Record<string, number[]> = {
      "dragon-crown": [4, 4, 6],
      "greenhouse-prizewinner": [8, 6, 8],
      "midnight-train": [7, 6, 4, 5],
      "missing-blue-rosette": [4, 4, 6],
      "missing-rum-baba": [7, 5],
      "mock-case": [6, 4, 5],
      "the-stopped-clock": [5, 8, 7, 9],
    };
    for (const file of jsonIn(CASES)) {
      const graph = validateClueGraph(readJson(file));
      expect(migrateCase(asFormat4(graph, 30, { min: 30, max: 30 })), file).toEqual(graph);
      expect(migrateCase(graph), file).toEqual(graph);
      expect(culpritRoutes(graph).map((route) => route.turns), file).toEqual(routes[graph.metadata.id]);
    }
  });

  it("carries a recorded game over, case, world view and the formats it names, and leaves a migrated one alone", () => {
    const graph = validateClueGraph(readJson(path.join(CASES, "greenhouse-prizewinner.json")));
    const game = {
      blueprint: { schema_version: "clue-graph/4", metadata: { title: "x", time_budget: 30 }, clue_graph: asFormat4(graph, 30) },
      events: [{ payload: { case_format: "clue-graph/4" } }],
    };
    expect(migrateGame(game)).toEqual({
      blueprint: { schema_version: "clue-graph/5", metadata: { title: "x" }, clue_graph: graph },
      events: [{ payload: { case_format: "clue-graph/5" } }],
    });
    for (const file of jsonIn(GAMES)) expect(migrateGame(readJson(file)), file).toEqual(readJson(file));
  });

  it("leaves every blueprint break entry as it was: none touches the turn budget", () => {
    const cases = new Map(jsonIn(CASES).map((file) => [readJson(file).metadata.id, readJson(file)]));
    for (const file of jsonIn(BREAKS)) {
      const entry = readJson(file);
      expect(migrateBreakEntry(entry, cases.get(entry.case)), file).toEqual(entry);
    }
  });

  it("rewrites a file in place from the command line, and a second run writes the same bytes", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "migrate-clue-graph-"));
    try {
      const graph = validateClueGraph(readJson(path.join(CASES, "dragon-crown.json")));
      const file = path.join(dir, "case.json");
      fs.writeFileSync(file, JSON.stringify(asFormat4(graph, 24)));
      const run = () => spawnSync(process.execPath, ["scripts/migrate-clue-graph-5.mjs", file], { encoding: "utf8", timeout: 5000 });
      expect(run()).toMatchObject({ status: 0, stdout: "Migrated 1 files to clue-graph/5\n" });
      const once = fs.readFileSync(file, "utf8");
      expect(JSON.parse(once)).toEqual(graph);
      expect(run().status).toBe(0);
      expect(fs.readFileSync(file, "utf8")).toBe(once);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
