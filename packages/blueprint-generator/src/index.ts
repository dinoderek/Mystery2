import { CLUE_GRAPH_FORMAT } from "../../shared/src/clue-graph-schema.ts";
import { BlueprintGenerationError } from "./errors.ts";
import {
  ClueGraphBriefSchema,
  type ClueGraphBrief,
} from "./clue-graph-brief.ts";
import { loadClueGraphGeneratorPrompt } from "./prompt.ts";
import { CORE_TRUTH_INSTRUCTIONS, HIDDEN_TRUTH_INSTRUCTIONS } from "./hidden-truth.ts";

export { BlueprintGenerationError } from "./errors.ts";
export {
  ClueGraphBriefSchema,
  type ClueGraphBrief,
} from "./clue-graph-brief.ts";
export {
  HiddenTruthSeedSchema,
  projectHiddenTruth,
  hiddenTruthIssues,
  type HiddenTruthSeed,
} from "./hidden-truth.ts";

/** What a clue-graph case's agent is told to do with its brief; the craft is in the prompt. */
export const CLUE_GRAPH_GENERATION_INSTRUCTIONS =
  `Write one ${CLUE_GRAPH_FORMAT} case for story_brief to ./case.json, following ./CLAUDE.md. Set metadata.size to size, metadata.difficulty to difficulty, and metadata.size_overrides to sizeOverrides when it is given.`;

/**
 * The prompt for a clue-graph case: the clue-graph generator prompt alone, as
 * the system prompt, and the brief with its instructions. The agent writes the
 * case in a workspace, so there is no response schema.
 */
export async function buildClueGraphGenerationChatInput(
  storyBrief: ClueGraphBrief,
): Promise<{ systemPrompt: string; userMessageContent: string }> {
  const parsedBrief = ClueGraphBriefSchema.safeParse(storyBrief);
  if (!parsedBrief.success) {
    throw new BlueprintGenerationError(
      "INVALID_STORY_BRIEF",
      "Story brief failed validation",
      {
        issues: parsedBrief.error.issues,
      },
    );
  }
  return {
    systemPrompt:
      (await loadClueGraphGeneratorPrompt()) +
      (parsedBrief.data.hiddenTruth
        ? `\n\n## Fixed hidden truth\n\n${HIDDEN_TRUTH_INSTRUCTIONS}\n`
        : parsedBrief.data.coreTruth ? `\n\n## Creative expansion\n\n${CORE_TRUTH_INSTRUCTIONS}\n` : ""),
    userMessageContent: JSON.stringify({
      story_brief: parsedBrief.data,
      instructions: CLUE_GRAPH_GENERATION_INSTRUCTIONS,
    }),
  };
}
