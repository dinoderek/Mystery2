// Shared prompt fragments (`packages/shared/src/prompt-assembly.ts`): the case
// format, put into the generator prompt, and the bar, put into the blueprint
// judges' preamble, each stated once and put in as the prompt is read. The generator prompt is held
// to a stored snapshot here; the preamble is held by the blueprint judges'
// system-prompt snapshots (`eval-snapshots.test.ts`).
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { buildClueGraphGenerationChatInput, CLUE_GRAPH_GENERATION_INSTRUCTIONS } from "../../../packages/blueprint-generator/src/index.ts";
import { ClueGraphBriefSchema } from "../../../packages/blueprint-generator/src/clue-graph-brief.ts";
import { loadJudge } from "../../../evaluation/core/judge-loader.ts";
import { THE_BAR } from "../../../packages/shared/src/clue-graph-bar.ts";
import { CLUE_GRAPH_FORMAT } from "../../../packages/shared/src/clue-graph-schema.ts";
import { assemblePrompt, fragment, fragmentsNamed, quote, readAssembled } from "../../../packages/shared/src/prompt-assembly.ts";
import { RECORDING } from "./eval-snapshot-store.ts";

const ROOT = process.cwd();
const GENERATOR_PROMPT = path.join(ROOT, "packages/blueprint-generator/src/clue-graph-prompt.md");
const PREAMBLE = path.join(ROOT, "evaluation/prompts/clue-graph-judge-system.md");
const GENERATOR_SNAPSHOT = path.join(ROOT, "tests/api/unit/snapshots/generator/clue-graph-prompt.txt");
const read = (file: string) => fs.readFileSync(file, "utf8");

describe("assembling a prompt", () => {
  it("puts a fragment in for its line, and a quoted one as a Markdown quote wrapped to 78 columns", () => {
    expect(assemblePrompt("Before\n{{fragment: case-format}}\nAfter")).toBe(`Before\n${fragment("case-format")}\nAfter`);
    const quoted = assemblePrompt("{{quote: the-bar}}");
    expect(quoted.split("\n").every((line) => line.startsWith(">") && line.length <= 78)).toBe(true);
    expect(quoted.replace(/^> ?/gm, "").replace(/\s+/g, " ")).toBe(THE_BAR);
    expect(quote("one\n\ntwo")).toBe("> one\n>\n> two");
  });

  it("leaves any other line alone, a marker within a line or another template's included", () => {
    for (const text of ["{{persona}}", "say {{fragment: case-format}} here", "{{fragment: Case Format}}"])
      expect(assemblePrompt(text)).toBe(text);
  });

  it("throws for a fragment there is not", () => {
    expect(() => assemblePrompt("{{fragment: no-such-thing}}")).toThrow('No prompt fragment "no-such-thing"');
  });
});

describe("a brief", () => {
  it("requires a difficulty, and only takes a band there is", () => {
    const brief = { brief: "A missing cake at a village fete.", size: "small" };
    expect(ClueGraphBriefSchema.safeParse(brief).error?.issues).toEqual([
      expect.objectContaining({ path: ["difficulty"], message: "Required" }),
    ]);
    for (const difficulty of ["easy", "medium", "hard"]) expect(ClueGraphBriefSchema.parse({ ...brief, difficulty })).toMatchObject({ difficulty });
    expect(ClueGraphBriefSchema.safeParse({ ...brief, difficulty: "fiendish" }).success).toBe(false);
  });
});

describe("the shared fragments", () => {
  it("state the case format in the generator prompt, and the bar there and in the judges' preamble, once each", () => {
    expect(fragmentsNamed(read(GENERATOR_PROMPT))).toEqual(["the-bar", "case-format"]);
    expect(fragmentsNamed(read(PREAMBLE))).toEqual(["the-bar"]);
  });

  it("reach the generator and every blueprint judge assembled", async () => {
    const { systemPrompt, userMessageContent } = await buildClueGraphGenerationChatInput({ brief: "A missing cake at a village fete.", size: "small", difficulty: "easy" });
    expect(systemPrompt).toContain(fragment("case-format"));
    expect(systemPrompt).toContain("Write each link on one clue only");
    expect(systemPrompt).toMatch(/Two lies may\s+confirm each other/);
    expect(systemPrompt).not.toContain("{{");
    expect(JSON.parse(userMessageContent).instructions).toBe(CLUE_GRAPH_GENERATION_INSTRUCTIONS);
    expect(CLUE_GRAPH_GENERATION_INSTRUCTIONS).toContain(`one ${CLUE_GRAPH_FORMAT} case`);
    const judge = await loadJudge("cg_soundness");
    expect(judge.preamble).toBe(readAssembled(PREAMBLE));
    expect(judge.preamble).not.toContain("{{");
  });

  it("assemble the generator prompt as its stored snapshot", () => {
    // Recorded with `npm run test:snapshots:record`, with the other prompt snapshots.
    if (RECORDING) fs.writeFileSync(GENERATOR_SNAPSHOT, readAssembled(GENERATOR_PROMPT));
    expect(readAssembled(GENERATOR_PROMPT)).toBe(read(GENERATOR_SNAPSHOT));
  });
});
