// The validator's last word on a culprit the clues reach but no route does:
// the route search, stopped at its bound, finds none. The committed cases never
// get there, so the search is stubbed to say so.
import fs from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

vi.mock("../../../packages/shared/src/clue-graph-route.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../packages/shared/src/clue-graph-route.ts")>()),
  cheapestRoute: () => null,
}));

const { validateClueGraph } = await import("../../../packages/shared/src/clue-graph-validator.ts");

describe("a culprit with no route", () => {
  it("is reported on the culprit's rule, as having no route without a bluff", () => {
    const graph = JSON.parse(fs.readFileSync("blueprints/clue-graph/greenhouse-prizewinner.json", "utf8"));
    let issues: string[] = [];
    try {
      validateClueGraph(graph, { story: false });
    } catch (error) {
      if (!(error instanceof z.ZodError)) throw error;
      issues = error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`);
    }
    expect(issues).toEqual(['conclusions.culprit_toby.rule: Conclusion "culprit_toby" has no route without a bluff']);
  });
});
