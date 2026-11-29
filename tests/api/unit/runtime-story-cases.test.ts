// Load each shipped story library through the runtime runner, including its
// natural questions. Stubs prove replay and grading without calling a model.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { expect, it } from "vitest";

import { COMMANDS } from "../../../evaluation/commands.ts";
import { runEval } from "../../../evaluation/core/dispatch.ts";
import { readSummary } from "../../../evaluation/runtime/lib/expect-summary.ts";

it.each(["greenhouse", "dragon-crown"])("loads and grades the %s story's natural questions", async (story) => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "mystery-story-cases-"));
  const lines: string[] = [];
  try {
    const code = await runEval([
      "judge", "turn", `evaluation/runtime/cases/clue-graph/${story}`,
      "--narrator", "narrator-stub", "--judge-binding", "judge-stub",
      "--samples", "1", "--output-root", scratch,
    ], { root: process.cwd(), env: process.env, out: (line) => lines.push(line), err: (line) => lines.push(line) }, COMMANDS);
    // A blueprint-blind narrator can fail expectations, but every sample must
    // run and be graded: loading, context and parser errors are failures here.
    expect([0, 2], lines.join("\n")).toContain(code);
    const [day] = fs.readdirSync(scratch);
    const [run] = fs.readdirSync(path.join(scratch, day));
    const summary = readSummary(path.join(scratch, day, run));
    expect(summary.complete).toBe(true);
    const natural = summary.narrators[0].cases.filter((entry) => entry.group === "natural-question");
    expect(natural.length).toBeGreaterThanOrEqual(3);
    for (const entry of natural) expect(entry).toMatchObject({ samples: 1, graded: 1, incomplete: 0 });
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
});
