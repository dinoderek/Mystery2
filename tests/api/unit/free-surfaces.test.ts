import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { validateClueGraph } from "../../../packages/shared/src/clue-graph-validator.ts";
import { buildGraphTalkContext } from "../../../packages/game-engine/src/clue-graph/narrator-context.ts";
import { replay } from "../../../packages/game-engine/src/clue-graph/play.ts";
import { mockGraphTalk } from "../../../packages/game-engine/src/ai-provider.ts";
import { surfaceCommand } from "../../../evaluation/free-surfaces/commands.ts";
import {
  freeSurfaces,
  probeRequest,
} from "../../../evaluation/free-surfaces/subjects.ts";
import type {
  ModelCallRequest,
  ModelCallResult,
} from "../../../evaluation/core/runner.ts";
import { readMockCaseGraph } from "../../testkit/src/mock-case.ts";
import { COMMANDS } from "../../../evaluation/commands.ts";
import { runEval } from "../../../evaluation/core/dispatch.ts";

const root = process.cwd();
const output = fs.mkdtempSync(path.join(os.tmpdir(), "free-surfaces-"));
afterAll(() => fs.rmSync(output, { recursive: true, force: true }));
const file = "blueprints/clue-graph/greenhouse-prizewinner.json";
const graph = validateClueGraph(JSON.parse(fs.readFileSync(file, "utf8")));

it("projects only free surfaces and suspect identities, without the answer", () => {
  const surface = freeSurfaces(graph);
  expect(Object.keys(surface)).toEqual([
    "opening",
    "common_knowledge",
    "characters",
    "suspects",
  ]);
  for (const person of Object.values(surface.characters))
    expect(Object.keys(person)).toEqual([
      "name",
      "appearance",
      "views",
      "about",
    ]);
  expect(surface.opening).toEqual(graph.opening.facts);
  expect(surface.suspects).toContain("toby");
  expect(surface.suspects).not.toContain("hale");
});

it("gives the real talk request the opening, views and about without fixing a manner", async () => {
  const request = await probeRequest(graph, "thorne");
  const context = JSON.parse(request.user).context.graph_talk_context;
  expect(context.opening).toEqual(graph.opening.facts);
  expect(context.character.views).toEqual(graph.characters.thorne.views);
  expect(context.character.about).toEqual(graph.characters.thorne.about);
  expect(JSON.parse(request.user).prompt).toContain("never a fixed manner");
});

describe("the mock's authored knowledge and refusal boundary", () => {
  const context = buildGraphTalkContext(
    graph,
    replay(graph, [{ type: "talk", character: "hale" }]),
    "hale",
    false,
  );
  it("answers timeless work questions from about", () => {
    const answer = mockGraphTalk(context, "Tell me about your work.");
    expect(answer.narration).toContain(graph.characters.hale.about![0]);
  });
  it("answers an authored opinion when asked by the person's displayed name", () => {
    const mock = readMockCaseGraph();
    const context = buildGraphTalkContext(mock, replay(mock, [{ type: "talk", character: "char-alice" }]), "char-alice", false);
    const answer = mockGraphTalk(context, "What do you think of Bob?");
    expect(answer.narration).toContain(mock.characters["char-alice"].views!["char-bob"]);
  });
  it.each([
    "What did you eat today?",
    "Where is another person now?",
    "How did the missing key get made?",
    "What is your routine here today?",
  ])("refuses an unauthored detail: %s", (question) => {
    const isolated = structuredClone(context);
    isolated.state = {
      ...isolated.state,
      says_first: [],
      answers_if_asked: [],
      shows_now: [],
      shows_when: [],
      secrets: [],
    };
    const answer = mockGraphTalk(isolated, question);
    expect(answer.narration).toContain("I don't know");
    expect(answer.lore).toEqual([]);
  });
});

describe("bounded eval commands, running their whole main path on a fake model", () => {
  it.each(["blind-guess", "off-case-probes"] as const)(
    "prints %s planned calls before the first invocation and writes its result",
    async (mode) => {
      const lines: string[] = [];
      let calls = 0;
      async function fake<T>(
        request: ModelCallRequest<T>,
      ): Promise<ModelCallResult<T>> {
        expect(lines[0]).toMatch(/^Planned calls:/);
        expect(request.binding.retries).toBe(0);
      calls++;
        let value: unknown;
        if (request.step.startsWith("guess")) value = { culprit: "mia" };
        else if (request.step === "probe-judge") value = { findings: [] };
        else {
          const sent = JSON.parse(request.userMessage);
          value = mockGraphTalk(
            sent.context.graph_talk_context,
            sent.context.player_input,
          );
        }
        const answer = JSON.stringify(value);
        return {
          ok: true,
          answer,
          value: request.parse!(answer),
          call: {
            binding: request.binding.name,
            model: null,
            prompt_sha256: "a".repeat(64),
            duration_ms: 0,
            cost_usd: null,
            tokens: null,
            attempts: [
              {
                attempt: 1,
                outcome: "ok",
                duration_ms: 0,
                cost_usd: null,
                tokens: null,
              },
            ],
          },
        };
      }
      const command = surfaceCommand(mode, fake);
      const code = await command.run(
        [
          file,
          "--narrator",
          "narrator-stub",
          "--judge-binding",
          "judge-stub",
          "--output-root",
          output,
        ],
        {
          root,
          out: (line) => lines.push(line),
          err: (line) => lines.push(line),
          env: {},
        },
      );
      expect(code).toBe(0);
      expect(calls).toBe(mode === "blind-guess" ? 3 : 6);
      if (mode === "blind-guess")
        expect(lines.join("\n")).toContain("chance 33.3% (1/3)");
    },
  );
  it.each(["blind-guess", "off-case-probes"] as const)(
    "refuses %s over its remaining cap before calling",
    async (mode) => {
      const command = surfaceCommand(mode, async () => {
        throw new Error("must not run");
      });
      await expect(
        command.run([file, "--spent", mode === "blind-guess" ? "14" : "149"], {
          root,
          out() {},
          err() {},
          env: {},
        }),
      ).rejects.toThrow("call cap exceeded");
    },
  );
  it("registers both commands and supports dry runs and errors through the dispatcher", async () => {
    const context = { root, out() {}, err() {}, env: {} };
    expect(await runEval(["blind-guess", "--dry-run"], context, COMMANDS)).toBe(
      0,
    );
    expect(
      await runEval(["off-case-probes", "--dry-run"], context, COMMANDS),
    ).toBe(0);
    expect(
      await runEval(["blind-guess", "--samples", "4"], context, COMMANDS),
    ).toBe(1);
  });
});
