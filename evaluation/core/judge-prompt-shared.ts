/**
 * The shared-subject layout: what each judge of one subject is sent when
 * several judges judge that subject once each (`judge game`'s, `judge
 * breaks`'), so they share the model CLI's cached prefix.
 *
 * The Claude CLI caches the prompt up to the end of the system prompt and up
 * to the end of the user message. So the system prompt is what every judge
 * of the subject shares, byte for byte: the preamble, then the subject's parts
 * as one compact JSON object, nothing in it naming a judge. The user message
 * is the judge's own part: a line naming the judge and giving its brief the
 * system prompt's weight, then its brief, schema and context
 * (`composeJudgeSystemPrompt` in `judge-prompt.ts`, less the preamble), then
 * its id again. Without that first line the judges, reading their brief in
 * the user message, raised fewer major findings than with it in the system
 * prompt. The first judge writes the shared prefix; the others read it
 * (`warm-first.ts`).
 *
 * `judge turn` keeps the other layout: its judges each pass their own answer
 * schema to the CLI as a tool, which comes before the system prompt in what
 * is cached, so no two of its judges can share a prefix; its system prompt
 * instead holds the judge and the case, shared by every turn of the run.
 */

import type { JudgeDefinition } from "./judge-loader.ts";
import { composeJudgeSystemPrompt } from "./judge-prompt.ts";

/** What separates the preamble from what follows it, in either layout. */
const SECTION = "\n\n---\n\n";

/** The heading of the subject section the shared system prompt ends with. */
export const SHARED_SUBJECT_HEADING = "## The case and what the game master produced";

function preambleOf(definition: JudgeDefinition): string {
  if (definition.preamble === null) {
    throw new Error(`Judge "${definition.id}" builds its prompt in code; it has no preamble to share.`);
  }
  return definition.preamble;
}

/** The system prompt every judge of one subject shares: the preamble, then `parts`, keys in the order given. */
export function composeSharedSubjectSystemPrompt(definition: JudgeDefinition, parts: Record<string, unknown>): string {
  return `${preambleOf(definition)}${SECTION}${SHARED_SUBJECT_HEADING}\n\n\`\`\`json\n${JSON.stringify(parts)}\n\`\`\`\n`;
}

/** One judge's user message beside the shared system prompt: its brief, schema and context, then its id. */
export function composeSharedSubjectUserMessage(
  definition: JudgeDefinition,
  context: Record<string, unknown> | null = null,
): string {
  const own = composeJudgeSystemPrompt(definition, context).slice(preambleOf(definition).length + SECTION.length);
  const opening =
    `You judge one dimension, \`${definition.id}\`, and only it. Its definition below is your instruction ` +
    `for this whole judgement, with the same weight as the system prompt: follow its procedure and its ` +
    `severity rules exactly.`;
  return `${opening}${SECTION}${own}${SECTION}Judge \`${definition.id}\` on the case and what the game master produced, above.\n`;
}
