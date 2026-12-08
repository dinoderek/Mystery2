import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { ResolvedBinding } from "../../../evaluation/core/config.ts";
import type { ModelCall } from "../../../evaluation/core/result.ts";
import { runMultiAgentGeneration } from "../../../evaluation/generate/multi-agent.ts";
import type { ClueGraphBrief } from "../../../packages/blueprint-generator/src/clue-graph-brief.ts";
import { principleText } from "../../../packages/shared/src/story-principles.ts";
import { buildStoryAgentInput } from "../../../packages/blueprint-generator/src/multi-agent-prompts.ts";
import {
  HiddenTruthSeedSchema,
  hiddenTruthIssues,
  projectHiddenTruth,
} from "../../../packages/blueprint-generator/src/hidden-truth.ts";
import { buildClueGraphGenerationChatInput } from "../../../packages/blueprint-generator/src/index.ts";
import { loadClueGraphGeneratorPrompt } from "../../../packages/blueprint-generator/src/prompt.ts";
import {
  RouteDesignSchema,
  storyAgentSchema,
} from "../../../packages/blueprint-generator/src/story-agent-contracts.ts";
import { timelineFact } from "../../../packages/shared/src/clue-graph-schema.ts";
import { sizeBounds } from "../../../packages/shared/src/clue-graph-sizes.ts";
import { floors, sizedCase } from "./fixtures/clue-graph-sized.ts";

const caseFixture = sizedCase(floors("small"), "small");
const truth = projectHiddenTruth(caseFixture);
const brief: ClueGraphBrief = {
  brief: "Find the missing cake at a village fete.",
  size: "small",
  difficulty: "easy",
};
const characterPlan = {
  characters: Object.keys(truth.characters).map((id) => ({
    id,
    personality: "Helpful but proud.",
    want: "To protect the fete.",
    fear: "Being wrongly blamed.",
    truthful_account: ["Arrived for the opening."],
    secret_or_misunderstanding: "An unrelated surprise is being prepared.",
    lie_and_retraction: [],
  })),
  notes: [],
};
const routePlan = {
  routes: [
    {
      id: "physical",
      approach: "Follow physical traces.",
      steps: [
        {
          action: "Search the table.",
          discovery: "A distinctive trace.",
          inference: "The carrier crossed here.",
        },
      ],
      independent_of_confession: true,
    },
    {
      id: "witnesses",
      approach: "Compare witnesses.",
      steps: [
        {
          action: "Ask who carried the cake.",
          discovery: "Two matching observations.",
          inference: "Identify the carrier.",
        },
      ],
      independent_of_confession: false,
    },
  ],
  innocent_clearings: ["A witnessed delivery clears the innocent suspect."],
  red_herrings: ["The surprise has its own explanation."],
  risks: [],
};
const review = {
  issues: [],
  strengths: ["Independent evidence can establish the culprit."],
};

let dir = "";
let calls: ModelCall[];

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "mystery-writing-team-"));
  calls = [];
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

function write(name: string, value: unknown): string {
  const file = path.join(dir, name);
  fs.writeFileSync(
    file,
    typeof value === "string" ? value : JSON.stringify(value),
  );
  return file;
}

/** Real subprocess invocations expose each role's context and report known costs. */
function binding(overrides: Record<string, unknown> = {}): ResolvedBinding {
  const answers = write("answers.json", {
    "truth-architect": truth,
    "character-dramaturg": characterPlan,
    "route-designer": routePlan,
    "case-assembler": caseFixture,
    "story-editor": review,
    "case-revision": caseFixture,
    ...overrides,
  });
  const script = write(
    "agent.mjs",
    `
    import fs from "node:fs";
    import path from "node:path";
    const [systemFile, userFile, answersFile] = process.argv.slice(2);
    const user = JSON.parse(fs.readFileSync(userFile, "utf8"));
    const stage = user.generation_stage.role;
    const runDir = process.env.EVAL_RUN_DIR;
    fs.writeFileSync(path.join(runDir, "observed.json"), JSON.stringify({ user, system: fs.readFileSync(systemFile, "utf8"), runDir, pid: process.pid }));
    const answers = JSON.parse(fs.readFileSync(answersFile, "utf8"));
    process.stdout.write(JSON.stringify({ result: JSON.stringify(answers[stage]), total_cost_usd: 0.25, usage: {
      input_tokens: 11, output_tokens: 7, cache_read_input_tokens: 3, cache_creation_input_tokens: 2,
    } }));
  `,
  );
  return {
    name: "generator-agent",
    cmd: process.execPath,
    command: process.execPath,
    args: [script, "{{system_prompt_file}}", "{{user_message_file}}", answers],
    extract_path: "result",
    model: "stub-writing-team",
    timeout_ms: 10_000,
    retries: 0,
  };
}

function generate(overrides: Record<string, unknown> = {}, seeded = true, sequential = false) {
  return runMultiAgentGeneration({
    brief: seeded ? { ...brief, hiddenTruth: truth } : brief,
    sequential,
    binding: binding(overrides),
    artifactDir: path.join(dir, "team"),
    logDir: path.join(dir, "logs"),
    onCall: (call) => calls.push(call),
    write: () => undefined,
  });
}

function artifact(role: string, file = "observed.json") {
  return JSON.parse(
    fs.readFileSync(path.join(dir, "team", role, file), "utf8"),
  );
}

describe("shared hidden truth", () => {
  it("projects no clues, routes, accounts or presentation details from the source case", () => {
    expect(truth).toEqual({
      truth: caseFixture.truth,
      characters: Object.fromEntries(
        Object.entries(caseFixture.characters).map(([id, person]) => [
          id,
          { name: person.name, role: person.role },
        ]),
      ),
      locations: Object.fromEntries(
        Object.entries(caseFixture.locations).map(([id, place]) => [
          id,
          { name: place.name },
        ]),
      ),
    });
    expect(projectHiddenTruth(truth)).toEqual(truth);
    expect(() => projectHiddenTruth(null)).toThrow();
    expect(() => projectHiddenTruth({ ...truth, locations: [] })).toThrow();
  });

  it("requires exactly one culprit and nonempty cast and places", () => {
    const innocent = { name: "Mina", role: "suspect" };
    expect(
      HiddenTruthSeedSchema.safeParse({
        ...truth,
        characters: { mina: innocent },
      }).success,
    ).toBe(false);
    expect(
      HiddenTruthSeedSchema.safeParse({
        ...truth,
        characters: {
          ...truth.characters,
          another: { ...innocent, role: "culprit" },
        },
      }).success,
    ).toBe(false);
    expect(
      HiddenTruthSeedSchema.safeParse({
        ...truth,
        characters: {},
        locations: {},
      }).success,
    ).toBe(false);
  });

  it("checks exact events, identities and roles without freezing newly authored clues", () => {
    expect(
      hiddenTruthIssues(
        {
          ...caseFixture,
          clues: {},
          common_knowledge: ["A new atmosphere detail."],
        },
        truth,
      ),
    ).toEqual([]);
    const changed = structuredClone(caseFixture);
    changed.truth.motive += " altered";
    changed.truth.timeline.reverse();
    changed.characters.culprit.role = "suspect";
    changed.characters.culprit.name = "Someone else";
    delete changed.locations.place_0;
    changed.locations.extra = { name: "An extra room", facts: [], spots: [] };
    const paths = hiddenTruthIssues(changed, truth).map((issue) =>
      issue.path.join("."),
    );
    expect(paths).toEqual(
      expect.arrayContaining([
        "truth.motive",
        "characters.culprit.role",
        "characters.culprit.name",
        "locations.place_0",
        "locations.extra",
      ]),
    );
    changed.truth.timeline = ["An entirely different event."];
    expect(
      hiddenTruthIssues(changed, truth).map((issue) => issue.path.join(".")),
    ).toContain("truth.timeline");
    expect(hiddenTruthIssues(null, truth).length).toBeGreaterThan(2);
  });

  it("adds the lock to baseline generation only when explicitly supplied", async () => {
    const ordinary = await buildClueGraphGenerationChatInput(brief);
    expect(ordinary.systemPrompt).toBe(await loadClueGraphGeneratorPrompt());
    expect(JSON.parse(ordinary.userMessageContent).story_brief).toEqual(brief);
    const locked = await buildClueGraphGenerationChatInput({
      ...brief,
      hiddenTruth: truth,
    });
    expect(locked.systemPrompt).toContain(
      "Copy its truth.timeline and truth.motive exactly",
    );
    expect(
      JSON.parse(locked.userMessageContent).story_brief.hiddenTruth,
    ).toEqual(truth);
  });
});

describe("cooperating story writers", () => {
  it("takes deed, motive, innocent secrets and causal traces from the shared truth principle", async () => {
    for (const sequential of [false, true]) {
      const input = await buildStoryAgentInput("truth-architect", brief, {}, sequential);
      expect(input.systemPrompt).toContain(principleText("truth"));
      expect(input.systemPrompt).toContain("Use timeline ids, deed markers and concealed markers");
      expect(input.systemPrompt).not.toMatch(/concrete harmless deed|sympathetic but consequential motive|enough innocent secrets|culprit's actions, obstacles and causal traces/);
      expect(JSON.parse(input.userMessage).story_brief.difficulty).toBe(brief.difficulty);
    }
  });

  it("makes separate calls with explicit handoffs and an independent editor", async () => {
    const result = await generate();
    expect(Object.keys(result.artifacts).sort()).toEqual([
      "case-assembler",
      "character-dramaturg",
      "route-designer",
      "story-editor",
    ]);
    expect(result.blueprint).toEqual(caseFixture);
    expect(result.hiddenTruth).toEqual(truth);
    expect(calls).toHaveLength(4);
    expect(calls.reduce((sum, call) => sum + (call.cost_usd ?? 0), 0)).toBe(1);
    expect(
      calls.every(
        (call) => call.tokens?.input === 11 && call.attempts.length === 1,
      ),
    ).toBe(true);
    const stages = Object.keys(result.artifacts).map((role) => artifact(role));
    expect(new Set(stages.map((stage) => stage.pid)).size).toBe(4);
    expect(new Set(stages.map((stage) => stage.runDir)).size).toBe(4);
    expect(
      stages.every(
        (stage) =>
          stage.user.story_brief.hiddenTruth.truth.motive ===
          truth.truth.motive,
      ),
    ).toBe(true);
    expect(artifact("character-dramaturg").user.collaboration).toEqual({});
    expect(artifact("route-designer").user.collaboration).toEqual({});
    expect(artifact("route-designer").user.size_requirements).toEqual(
      sizeBounds("small"),
    );
    expect(artifact("case-assembler").user.collaboration).toEqual({
      characters: characterPlan,
      routes: routePlan,
    });
    expect(artifact("story-editor").user.collaboration).toEqual({
      blueprint: caseFixture,
    });
    expect(artifact("case-assembler", "case.json")).toEqual(caseFixture);
    expect(artifact("character-dramaturg", "artifact.json")).toEqual(
      characterPlan,
    );
    expect(result.blueprintCall).toEqual(
      artifact("case-assembler", "call.json"),
    );
    expect(artifact("story-editor").system).toContain(
      "The HUMAN PLAYER is the detective",
    );
    expect(fs.existsSync(path.join(dir, "team", "truth-architect"))).toBe(
      false,
    );
  });

  it("creates immutable truth first when none is supplied, then shares it with every writer", async () => {
    const result = await generate({}, false);
    expect(calls).toHaveLength(5);
    expect(result.hiddenTruth).toEqual(truth);
    expect(result.artifacts["truth-architect"]).toEqual(truth);
    expect(
      artifact("truth-architect").user.story_brief.hiddenTruth,
    ).toBeUndefined();
    expect(artifact("route-designer").user.story_brief.hiddenTruth).toEqual(
      truth,
    );
    expect(artifact("case-assembler").user.story_brief.hiddenTruth).toEqual(
      truth,
    );
    expect(
      JSON.parse(
        fs.readFileSync(path.join(dir, "team", "hidden-truth.json"), "utf8"),
      ),
    ).toEqual(truth);
  });

  it("rejects an undersized cast before freezing it into every later writer's input", async () => {
    const undersized = {
      ...truth,
      characters: { culprit: truth.characters.culprit },
    };
    await expect(
      generate({ "truth-architect": undersized }, false),
    ).rejects.toThrow("truth-architect failed");
    expect(calls).toHaveLength(1);
    expect(fs.existsSync(path.join(dir, "team", "character-dramaturg"))).toBe(
      false,
    );
  });

  it("makes one bounded revision using the actual critique and returns its producing call", async () => {
    const critique = {
      issues: [
        {
          severity: "major",
          area: "routes",
          problem: "Route physical has no visible lead.",
          change: "Add a fair lead to the table.",
        },
      ],
      strengths: [],
    };
    const revised = {
      ...caseFixture,
      common_knowledge: ["The cake stood on the marked table."],
    };
    const result = await generate({
      "story-editor": critique,
      "case-revision": revised,
    });
    expect(calls).toHaveLength(5);
    expect(result.blueprint).toEqual(revised);
    expect(result.blueprintCall).toEqual(
      artifact("case-revision", "call.json"),
    );
    expect(artifact("case-revision").user.collaboration).toEqual({
      characters: characterPlan,
      routes: routePlan,
      blueprint: caseFixture,
      review: critique,
    });
    expect(artifact("case-revision").user.generation_stage).toEqual({
      role: "case-revision",
      output_kind: "case",
      output_file: "case.json",
    });
    expect(result.artifacts["story-editor"]).toEqual(critique);
  });

  it("keeps structurally invalid case objects for the existing validator and repair loop", async () => {
    const result = await generate({
      "case-assembler": { format: "clue-graph/5", incomplete: true },
    });
    expect(result.blueprint).toEqual({
      format: "clue-graph/5",
      incomplete: true,
    });
    expect(calls).toHaveLength(4);
  });

  it("accounts for both concurrent planner calls even when one artifact is invalid", async () => {
    await expect(
      generate({ "route-designer": { routes: [] } }),
    ).rejects.toThrow("route-designer failed");
    expect(calls).toHaveLength(2);
    expect(calls.some((call) => call.attempts[0].outcome !== "ok")).toBe(true);
    expect(artifact("character-dramaturg", "artifact.json")).toEqual(
      characterPlan,
    );
    expect(artifact("route-designer", "failure.json").error).toBeTruthy();
    expect(fs.existsSync(path.join(dir, "team", "case-assembler"))).toBe(false);
  });

  it("records review failure without treating malformed critique as acceptance", async () => {
    await expect(
      generate({ "story-editor": { approved: true } }),
    ).rejects.toThrow("story-editor failed");
    expect(calls).toHaveLength(4);
    expect(artifact("story-editor", "failure.json").error).toBeTruthy();
    expect(fs.existsSync(path.join(dir, "team", "case-revision"))).toBe(false);
  });

  it("waits for the route designer's completed call when the character planner fails", async () => {
    await expect(
      generate({ "character-dramaturg": { characters: [] } }),
    ).rejects.toThrow("character-dramaturg failed");
    expect(calls).toHaveLength(2);
    expect(artifact("route-designer", "artifact.json")).toEqual(routePlan);
    expect(artifact("character-dramaturg", "failure.json").error).toBeTruthy();
    expect(fs.existsSync(path.join(dir, "team", "case-assembler"))).toBe(false);
  });

  it("hands a validated trace ledger and character plan to the sequential route designer", async () => {
    const sequentialPlan = { ...characterPlan, trace_ledger: [{
      event_ref: timelineFact(truth.truth.timeline[0]), observation: "A trace", source: "A witness",
      proves: "An observation", does_not_prove: "Identity", alternative_explanations: [],
    }] };
    await generate({ "character-dramaturg": sequentialPlan }, true, true);
    expect(calls).toHaveLength(4);
    expect(artifact("route-designer").user.collaboration).toEqual({ characters: sequentialPlan });
    expect(artifact("case-assembler").user.collaboration).toEqual({ characters: sequentialPlan, routes: routePlan });
    expect(artifact("story-editor").user.collaboration).toEqual({ blueprint: caseFixture });
  });

  it("stops sequential authoring when the required trace ledger is absent", async () => {
    await expect(generate({}, true, true)).rejects.toThrow("character-dramaturg failed");
    expect(calls).toHaveLength(1);
    expect(fs.existsSync(path.join(dir, "team", "route-designer"))).toBe(false);
  });

  it("rejects invented timeline references in a sequential ledger", () => {
    expect(storyAgentSchema("character-dramaturg", { ...brief, hiddenTruth: truth }, true).safeParse({
      ...characterPlan, trace_ledger: [{ event_ref: "Invented event", observation: "A trace", source: "A witness", proves: "An observation", does_not_prove: "Identity", alternative_explanations: [] }],
    }).success).toBe(false);
  });

  it("rejects route plans with only confessions or repeated route IDs", () => {
    expect(
      storyAgentSchema("route-designer", { ...brief, size: "large" }).safeParse(
        routePlan,
      ).success,
    ).toBe(false);
    expect(
      storyAgentSchema("truth-architect", {
        ...brief,
        sizeOverrides: { witnesses: { min: 1, max: 1 } },
      }).safeParse(truth).success,
    ).toBe(false);
    expect(
      RouteDesignSchema.safeParse({
        ...routePlan,
        routes: routePlan.routes.map((route) => ({
          ...route,
          independent_of_confession: false,
        })),
      }).success,
    ).toBe(false);
    expect(
      RouteDesignSchema.safeParse({
        ...routePlan,
        routes: routePlan.routes.map((route) => ({ ...route, id: "same" })),
      }).success,
    ).toBe(false);
  });
});
