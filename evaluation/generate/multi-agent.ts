import fs from "node:fs/promises";
import path from "node:path";

import {
  ClueGraphBriefSchema,
  type ClueGraphBrief,
} from "../../packages/blueprint-generator/src/clue-graph-brief.ts";
import {
  HiddenTruthSeedSchema,
  type HiddenTruthSeed,
} from "../../packages/blueprint-generator/src/hidden-truth.ts";
import { buildStoryAgentInput } from "../../packages/blueprint-generator/src/multi-agent-prompts.ts";
import {
  StoryReviewSchema,
  storyAgentSchema,
  type StoryAgentRole,
} from "../../packages/blueprint-generator/src/story-agent-contracts.ts";
import type { ResolvedBinding } from "../core/config.ts";
import type { ModelCall } from "../core/result.ts";
import { runModel } from "../core/runner.ts";

export interface MultiAgentGenerationOptions {
  brief: ClueGraphBrief;
  /** Pass character and trace planning to the route designer instead of running them concurrently. */
  sequential?: boolean;
  binding: ResolvedBinding;
  logDir: string;
  artifactDir: string;
  /** Called for every completed call, including failures, before any failure is thrown. */
  onCall: (call: ModelCall) => void;
  write?: (line: string) => void;
}

export interface MultiAgentGeneration {
  blueprint: unknown;
  blueprintCall: ModelCall;
  hiddenTruth: HiddenTruthSeed;
  artifacts: Record<string, unknown>;
}

interface StageOutput {
  value: unknown;
  call: ModelCall;
}

async function writeJson(file: string, value: unknown): Promise<void> {
  await fs.writeFile(file, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

/** One fresh model invocation per role; only its explicit context crosses the handoff. */
async function runStage(
  options: MultiAgentGenerationOptions,
  artifacts: Record<string, unknown>,
  role: StoryAgentRole,
  brief: ClueGraphBrief,
  collaboration: Record<string, unknown> = {},
): Promise<StageOutput> {
  const stageDir = path.join(options.artifactDir, role);
  await fs.mkdir(stageDir, { recursive: true });
  const input = await buildStoryAgentInput(role, brief, collaboration, options.sequential);
  const message = JSON.parse(input.userMessage) as {
    generation_stage: { output_file: string };
  };
  await writeJson(path.join(stageDir, "input.json"), message);
  options.write?.(`[eval] writing team: ${role}`);
  const outcome = await runModel({
    binding: options.binding,
    step: role,
    systemPrompt: input.systemPrompt,
    userMessage: input.userMessage,
    answerSchema: input.answerSchema,
    logDir: options.logDir,
    env: { EVAL_RUN_DIR: stageDir },
    parse: (answer) => storyAgentSchema(role, brief, options.sequential).parse(JSON.parse(answer)),
  });
  options.onCall(outcome.call);
  await writeJson(path.join(stageDir, "call.json"), outcome.call);
  if (!outcome.ok) {
    await writeJson(path.join(stageDir, "failure.json"), {
      error: outcome.error,
    });
    throw Object.assign(new Error(`${role} failed: ${outcome.error}`), {
      runErrorStage: role,
    });
  }
  artifacts[role] = outcome.value;
  await writeJson(
    path.join(stageDir, message.generation_stage.output_file),
    outcome.value,
  );
  return { value: outcome.value, call: outcome.call };
}

/** Do not leave a concurrent planner running after its partner fails. Both calls remain accounted for. */
async function designInParallel(
  options: MultiAgentGenerationOptions,
  artifacts: Record<string, unknown>,
  brief: ClueGraphBrief,
): Promise<Record<string, unknown>> {
  const [characters, routes] = await Promise.allSettled([
    runStage(options, artifacts, "character-dramaturg", brief),
    runStage(options, artifacts, "route-designer", brief),
  ]);
  if (characters.status === "rejected") throw characters.reason;
  if (routes.status === "rejected") throw routes.reason;
  return { characters: characters.value.value, routes: routes.value.value };
}

/** The trace ledger and character knowledge must exist before any route is designed. */
async function designSequentially(
  options: MultiAgentGenerationOptions,
  artifacts: Record<string, unknown>,
  brief: ClueGraphBrief,
): Promise<Record<string, unknown>> {
  const characters = await runStage(options, artifacts, "character-dramaturg", brief);
  const routes = await runStage(options, artifacts, "route-designer", brief, {
    characters: characters.value,
  });
  return { characters: characters.value, routes: routes.value };
}

/**
 * Cooperating writers create a case for a human detective. Plan/review artifacts
 * are not gameplay; the existing case checker and judges assess the final graph.
 */
export async function runMultiAgentGeneration(
  options: MultiAgentGenerationOptions,
): Promise<MultiAgentGeneration> {
  const artifacts: Record<string, unknown> = {};
  let brief = ClueGraphBriefSchema.parse(options.brief);
  const hiddenTruth =
    brief.hiddenTruth ??
    HiddenTruthSeedSchema.parse(
      (await runStage(options, artifacts, "truth-architect", brief)).value,
    );
  brief = { ...brief, hiddenTruth };
  await fs.mkdir(options.artifactDir, { recursive: true });
  await writeJson(
    path.join(options.artifactDir, "hidden-truth.json"),
    hiddenTruth,
  );
  const plans = options.sequential
    ? await designSequentially(options, artifacts, brief)
    : await designInParallel(options, artifacts, brief);
  let made = await runStage(options, artifacts, "case-assembler", brief, plans);
  // The reviewer receives the actual case, not the designers' intended story.
  const reviewed = await runStage(options, artifacts, "story-editor", brief, {
    blueprint: made.value,
  });
  const review = StoryReviewSchema.parse(reviewed.value);
  if (review.issues.length > 0) {
    made = await runStage(options, artifacts, "case-revision", brief, {
      ...plans,
      blueprint: made.value,
      review,
    });
  }
  return {
    blueprint: made.value,
    blueprintCall: made.call,
    hiddenTruth,
    artifacts,
  };
}
