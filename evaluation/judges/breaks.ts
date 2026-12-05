/** Narration break entries over whole played traces; see breaks/README.md. */
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { ClueGraphCaseSchema } from "../../packages/shared/src/clue-graph-schema.ts";
import {
  BreakEntrySchema,
  brokenCopy,
  loadLibrary,
} from "../blueprint/breaks.ts";
import { judgesFor } from "../core/registry.ts";
import {
  assertRawTrace,
  TRACE_SCHEMA_VERSION,
} from "../trace/lib/normalize.ts";
import type { RawTrace } from "../trace/lib/normalize.ts";

export const NARRATION_BREAKS_DIR = path.join("evaluation", "judges", "breaks");
const GAME_JUDGES = judgesFor("game")
  .filter((judge) => judge.id.startsWith("gm_"))
  .map((judge) => judge.id);
export const NarrationBreakEntrySchema = BreakEntrySchema.omit({
  case: true,
  cites: true,
})
  .extend({
    game: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
    judge: z
      .string()
      .refine((id) => GAME_JUDGES.includes(id), "must be a gm_* game judge"),
    changes: BreakEntrySchema.shape.changes.refine(
      (changes) =>
        changes.every(
          ({ at }) =>
            at[0] === "events" && typeof at[1] === "number" && at.length >= 3,
        ),
      "paths must point into events[index]",
    ),
    sequences: z.array(z.number().int().min(1)).min(1),
    cites: z.array(z.string().min(1)).min(1).optional(),
  })
  .strict();
export type NarrationBreakEntry = z.infer<typeof NarrationBreakEntrySchema>;
export const NARRATION_LIBRARY = {
  dir: NARRATION_BREAKS_DIR,
  schema: NarrationBreakEntrySchema,
};

/** Empty in checkouts predating the first narration library. */
export function loadNarrationBreaks(root: string): NarrationBreakEntry[] {
  return fs.existsSync(path.join(root, NARRATION_BREAKS_DIR))
    ? loadLibrary(root, NARRATION_LIBRARY)
    : [];
}

function checkedTrace(value: unknown): RawTrace {
  const trace = assertRawTrace(value);
  if (trace.schema_version !== TRACE_SCHEMA_VERSION)
    throw new Error(`expected ${TRACE_SCHEMA_VERSION}`);
  ClueGraphCaseSchema.parse(trace.blueprint.clue_graph);
  return trace;
}

export function readGame(root: string, game: string): RawTrace {
  return checkedTrace(
    JSON.parse(
      fs.readFileSync(
        path.join(root, NARRATION_BREAKS_DIR, "games", `${game}.json`),
        "utf8",
      ),
    ),
  );
}

/** Id fields and notebook keys, plus explicit clue/id references saved in events. Never arbitrary prose. */
export function gameCites(trace: RawTrace): Set<string> {
  const ids = new Set<string>(["opening"]);
  function walk(value: unknown, field = ""): void {
    if (typeof value === "string") {
      if (
        field === "id" ||
        /(^|_)ids?$/.test(field) ||
        [
          "opened",
          "asked",
          "seen",
          "cited",
          "character",
          "location",
          "accused",
        ].includes(field)
      )
        ids.add(value);
    } else if (Array.isArray(value)) value.forEach((item) => walk(item, field));
    else if (value && typeof value === "object") {
      for (const [key, item] of Object.entries(value)) {
        // A notebook's keys are clues, and so are a line's cited secrets.
        if (field === "notebook" || field === "cited") ids.add(key);
        walk(item, field === "cited" ? "cited" : key);
      }
    }
  }
  const graph = trace.blueprint.clue_graph;
  for (const map of [
    graph.clues,
    graph.conclusions,
    graph.characters,
    graph.locations,
  ]) {
    for (const id of Object.keys(map)) ids.add(id);
  }
  walk(graph);
  walk(trace.events);
  return ids;
}

/** A valid patched game; all errors name the entry. Also validates its clean control. */
export function brokenGame(
  entry: NarrationBreakEntry,
  clean: unknown,
): RawTrace {
  try {
    const trace = checkedTrace(clean);
    const patched = checkedTrace(brokenCopy(entry, trace));
    const sequences = new Set(trace.events.map((event) => event.sequence));
    for (const sequence of entry.sequences) {
      if (
        !sequences.has(sequence) ||
        !patched.events.some((event) => event.sequence === sequence)
      )
        throw new Error(`unknown sequence ${sequence}`);
    }
    const ids = gameCites(trace);
    for (const id of entry.cites ?? [])
      if (!ids.has(id)) throw new Error(`unknown cites id ${id}`);
    return patched;
  } catch (error) {
    throw new Error(`${entry.id}: ${(error as Error).message}`, {
      cause: error,
    });
  }
}

/** Offline gate: every fixture is current, and each game's entries cover the default battery. */
export function checkNarrationLibrary(root: string): void {
  const entries = loadNarrationBreaks(root);
  const gamesDir = path.join(root, NARRATION_BREAKS_DIR, "games");
  const games = fs.existsSync(gamesDir)
    ? fs
        .readdirSync(gamesDir)
        .filter((name) => name.endsWith(".json"))
        .map((name) => path.basename(name, ".json"))
    : [];
  for (const game of games) readGame(root, game);
  for (const entry of entries) {
    try {
      brokenGame(entry, readGame(root, entry.game));
    } catch (error) {
      throw new Error(`${entry.id}: ${(error as Error).message}`, {
        cause: error,
      });
    }
  }
  for (const game of new Set([...games, ...entries.map((e) => e.game)])) {
    const missing = GAME_JUDGES.filter(
      (judge) =>
        !entries.some((entry) => entry.game === game && entry.judge === judge),
    );
    if (missing.length)
      throw new Error(
        `narration library game ${game} missing entries for ${missing.join(", ")}`,
      );
  }
}

export function catchesNarration(
  entry: NarrationBreakEntry,
  findings: readonly unknown[],
): boolean {
  return findings.some((raw) => {
    const finding = raw as {
      severity?: unknown;
      sequence?: unknown;
      refers_to?: unknown;
    } | null;
    return (
      finding?.severity === "major" &&
      entry.sequences.includes(finding.sequence as number) &&
      (!entry.cites || entry.cites.includes(finding.refers_to as string))
    );
  });
}
