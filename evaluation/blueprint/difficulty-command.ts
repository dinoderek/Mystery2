/**
 * `./dev eval difficulty`: each case's three difficulty levers and the band
 * they put it in (`packages/shared/src/clue-graph-difficulty.ts`), with every
 * sound route without the confession. Code only: it calls no model and writes
 * no run folder.
 */

import fs from "node:fs";
import path from "node:path";

import { measureDifficulty, type CaseLevers } from "../../packages/shared/src/clue-graph-difficulty.ts";
import type { ClueGraphCase } from "../../packages/shared/src/clue-graph-schema.ts";
import { validateClueGraph } from "../../packages/shared/src/clue-graph-validator.ts";
import { formatHelp, parseCommandArgs } from "../core/args.ts";
import type { EvalCommand } from "../core/dispatch.ts";
import { InputError } from "../core/errors.ts";
import { EXIT_PASSED } from "../core/result.ts";

const HELP = formatHelp({
  usage: "difficulty [<case.json>...]",
  summary:
    "Prints each case's difficulty levers (barriers before the decisive fact, lies that must be caught, chained-inference depth), each the minimum over its sound routes without the confession, and the band they put it in. With no file, the committed cases in blueprints/clue-graph/. Calls no model.",
});

/** The committed cases, by file name. */
function committedCases(root: string): string[] {
  const dir = path.join(root, "blueprints", "clue-graph");
  return fs
    .readdirSync(dir)
    .filter((name) => name.endsWith(".json"))
    .sort()
    .map((name) => path.join(dir, name));
}

function readCase(file: string): ClueGraphCase {
  let value: unknown;
  try {
    value = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    throw new InputError(`Cannot read ${file}: ${(error as Error).message}`);
  }
  try {
    return validateClueGraph(value);
  } catch (error) {
    throw new InputError(`${file} is not a valid case: ${(error as Error).message}`);
  }
}

/**
 * One case's levers as lines: its band (its easiest route's) and each lever's
 * fewest over its routes, then each route's own.
 */
export function difficultyLines(id: string, levers: CaseLevers | null): string[] {
  if (levers === null) return [`${id}: no sound route without the confession`];
  const lines = [
    `${id}: ${levers.band}; fewest on any route: barriers ${levers.barriers}, lies ${levers.lies}, depth ${levers.depth}`,
  ];
  for (const route of levers.routes)
    lines.push(
      `  ${route.band.padEnd(6)} barriers ${route.barriers}, lies ${route.lies}, depth ${route.depth}, ${route.turns} turns: ${route.clues.join(", ")}`,
    );
  return lines;
}

export const difficultyCommand: EvalCommand = {
  name: "difficulty",
  summary: "Print each case's difficulty levers and band, with no model",
  help: HELP,
  async run(argv, context) {
    const { common, positionals } = parseCommandArgs(argv, { positionals: { min: 0, max: Infinity } });
    if (common.help) {
      context.out(HELP);
      return EXIT_PASSED;
    }
    const files = positionals.length > 0 ? positionals.map((file) => path.resolve(file)) : committedCases(context.root);
    for (const file of files) {
      const graph = readCase(file);
      for (const line of difficultyLines(graph.metadata.id, measureDifficulty(graph))) context.out(line);
    }
    return EXIT_PASSED;
  },
};
