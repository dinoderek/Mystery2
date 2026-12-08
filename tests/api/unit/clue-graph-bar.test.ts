// The one bar for clue logic (`docs/clue-graph.md`, "The bar"): the doc that
// owns it and every prompt that judges clue logic word it the same. Each copy
// is read out of its own text, as it is sent, so a one-word change to any of
// them fails. The blueprint judges' preamble takes it as a shared fragment.

import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { THE_BAR } from "../../../packages/shared/src/clue-graph-bar.ts";
import { fragmentsNamed, readAssembled } from "../../../packages/shared/src/prompt-assembly.ts";
import { GRAPH_JUDGE_PROMPT } from "../../../packages/game-engine/src/clue-graph/judge-guidance.ts";
import { GRAPH_TALK_PROMPT } from "../../../packages/game-engine/src/clue-graph/prompts.ts";

const ROOT = process.cwd();
const read = (file: string) => fs.readFileSync(path.join(ROOT, file), "utf8");

const START = "Would a reasonable person";
const END = "that night).";

/** The bar as one text words it: from its first words to its last, with Markdown quote marks and line breaks undone. Throws when the text does not hold it once. */
function barIn(text: string): string {
  const flat = text.replace(/^> ?/gm, "").replace(/\s+/g, " ");
  const start = flat.indexOf(START);
  if (start < 0 || flat.indexOf(START, start + 1) >= 0) throw new Error(`the bar must start "${START}" exactly once`);
  const end = flat.indexOf(END, start);
  if (end < 0) throw new Error(`the bar must end "${END}"`);
  return flat.slice(start, end + END.length);
}

const PLACES: [string, () => string][] = [
  ["docs/clue-graph.md, its owner", () => read("docs/clue-graph.md")],
  ["the blueprint judges' system prompt", () => readAssembled(path.join(ROOT, "evaluation/prompts/clue-graph-judge-system.md"))],
  ["the generator prompt", () => readAssembled(path.join(ROOT, "packages/blueprint-generator/src/clue-graph-prompt.md"))],
  ["the talk prompt", () => GRAPH_TALK_PROMPT],
  ["the accusation judge's prompt", () => GRAPH_JUDGE_PROMPT],
];

describe("the bar for clue logic", () => {
  it("is one sentence pair, starting and ending where the reader looks", () => {
    expect(THE_BAR.startsWith(START)).toBe(true);
    expect(THE_BAR.endsWith(END)).toBe(true);
    expect(barIn(THE_BAR)).toBe(THE_BAR);
  });

  it.each(PLACES)("is worded the same in %s", (_place, text) => {
    expect(barIn(text())).toBe(THE_BAR);
  });

  it.each(["evaluation/prompts/clue-graph-judge-system.md", "packages/blueprint-generator/src/clue-graph-prompt.md"])(
    "is the shared fragment in %s, not a copy of it",
    (file) => {
      const source = read(file);
      expect(fragmentsNamed(source)).toContain("the-bar");
      expect(source).not.toContain(START);
    },
  );

  it("fails on a one-word change to any copy", () => {
    for (const [, text] of PLACES) {
      const changed = text().replace("an innocent reading first", "a guilty reading first");
      expect(barIn(changed)).not.toBe(THE_BAR);
    }
  });
});
