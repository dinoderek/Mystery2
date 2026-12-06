import { isDeepStrictEqual } from "node:util";

import type { ClueGraphBrief } from "../../packages/blueprint-generator/src/clue-graph-brief.ts";
import { HiddenTruthSeedSchema, projectHiddenTruth } from "../../packages/blueprint-generator/src/hidden-truth.ts";
import type { HiddenTruthSeed } from "../../packages/blueprint-generator/src/hidden-truth.ts";
import { isClueGraphFile } from "../../packages/shared/src/clue-graph-schema.ts";
import { readJsonFile } from "../blueprint/inputs.ts";
import type { OptionValue } from "../core/args.ts";
import { InputError, UsageError } from "../core/errors.ts";

export const GENERATION_STRATEGIES = ["single-agent", "multi-agent", "multi-agent-sequential"] as const;
export type GenerationStrategy = (typeof GENERATION_STRATEGIES)[number];

export function generationStrategies(values: Record<string, OptionValue>): readonly GenerationStrategy[] {
  if (values.compare === true) {
    if (values.strategy !== undefined) throw new UsageError("--compare already selects all three strategies; omit --strategy");
    if (values.install === true) throw new UsageError("--compare keeps all candidates for review; install a chosen candidate separately");
    return GENERATION_STRATEGIES;
  }
  const requested = values.strategy ?? "single-agent";
  const strategy = requested === "multi-agent-parallel" ? "multi-agent" : requested;
  if (strategy !== "single-agent" && strategy !== "multi-agent" && strategy !== "multi-agent-sequential") {
    throw new UsageError(`--strategy must be single-agent, multi-agent-parallel (alias multi-agent), or multi-agent-sequential, got ${JSON.stringify(strategy)}`);
  }
  return [strategy];
}

/** An existing case is only a convenient truth source: none of its authored clues reach either arm. */
export async function readHiddenTruth(file: OptionValue): Promise<HiddenTruthSeed | undefined> {
  if (file === undefined) return undefined;
  if (typeof file !== "string") throw new UsageError("--truth needs a hidden-truth seed or case JSON path");
  const source = await readJsonFile(file, "hidden truth");
  try {
    return isClueGraphFile(source) ? projectHiddenTruth(source) : HiddenTruthSeedSchema.parse(source);
  } catch (error) {
    throw new InputError(`hidden truth ${file} is not a valid truth seed: ${(error as Error).message}`);
  }
}

export function lockBrief(brief: ClueGraphBrief, seed: HiddenTruthSeed | undefined, compare: boolean): ClueGraphBrief {
  if (brief.coreTruth && (seed || brief.hiddenTruth)) throw new InputError("Creative expansion takes coreTruth, not --truth or an existing hiddenTruth lock");
  if (seed && brief.hiddenTruth && !isDeepStrictEqual(seed, brief.hiddenTruth)) {
    throw new InputError("--truth disagrees with the brief's hiddenTruth; provide one identical truth for the comparison");
  }
  const locked = seed ? { ...brief, hiddenTruth: seed } : brief;
  if (compare && !locked.hiddenTruth && !locked.coreTruth) {
    throw new UsageError("--compare needs --truth <seed-or-case.json> or hiddenTruth/coreTruth in every brief, so all strategies receive the same facts");
  }
  return locked;
}
