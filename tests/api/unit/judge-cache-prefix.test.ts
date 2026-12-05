// What keeps the five `gm_*` judges of one game sharing the model CLI's prompt
// cache: the CLI caches up to the end of the system prompt, so that prompt must
// hold the case and the game, be the same bytes for every judge, and come out
// the same each time it is built. A change that puts a judge's id, a time or
// anything else that differs into it fails here, before any money is spent.
// The turn judges' version of this, one system prompt per judge for every turn
// of a run, is `runtime-judge-turn-cache.test.ts`.

import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { loadJudge } from "../../../evaluation/core/judge-loader.ts";
import { SHARED_SUBJECT_HEADING } from "../../../evaluation/core/judge-prompt-shared.ts";
import { judgesFor } from "../../../evaluation/core/registry.ts";
import { judgedCase } from "../../../evaluation/judges/index.ts";
import { buildGameJudgePrompt, prepareGameJudging } from "../../../evaluation/trace/judge-game.ts";

const GAME = path.join(process.cwd(), "evaluation/judges/breaks/games/missing-blue-rosette-57613af7.json");
const GM_JUDGES = judgesFor("game").map((entry) => entry.id);

/** Every game judge's prompt for the fixture game, built from a fresh read of it. */
async function buildAll(): Promise<Map<string, { systemPrompt: string; userMessage: string }>> {
  const run = prepareGameJudging(JSON.parse(fs.readFileSync(GAME, "utf8")));
  const built = new Map<string, { systemPrompt: string; userMessage: string }>();
  for (const id of GM_JUDGES) built.set(id, buildGameJudgePrompt(await loadJudge(id), null, run));
  return built;
}

describe("the prompt cache the game judges share", () => {
  it("covers all five game-master judges", () => {
    expect(GM_JUDGES).toEqual(["gm_roleplay", "gm_clue_discipline", "gm_fabrication", "gm_spoiler", "gm_refusal"]);
  });

  it("sends every judge of a game the same system prompt, holding the case and the game", async () => {
    const built = await buildAll();
    const systems = new Set([...built.values()].map((prompt) => prompt.systemPrompt));
    expect(systems.size).toBe(1);
    const [system] = systems;
    const trace = JSON.parse(fs.readFileSync(GAME, "utf8"));
    const { judgeSubject } = prepareGameJudging(trace);
    expect(system.endsWith(`${SHARED_SUBJECT_HEADING}\n\n\`\`\`json\n${JSON.stringify({ blueprint: judgedCase(trace.blueprint), subject: judgeSubject })}\n\`\`\`\n`)).toBe(true);
  });

  it("names no judge in the shared part; each judge's own part follows in its user message", async () => {
    const built = await buildAll();
    const [system] = new Set([...built.values()].map((prompt) => prompt.systemPrompt));
    expect(system).not.toContain("dimension_id");
    for (const id of GM_JUDGES) {
      expect(system).not.toContain(id);
      const definition = await loadJudge(id);
      const { userMessage } = built.get(id)!;
      // It opens by naming the judge, then gives its brief.
      expect(userMessage.startsWith(`You judge one dimension, \`${id}\``)).toBe(true);
      expect(userMessage).toContain(`\n\n---\n\n${definition.text}`);
    }
  });

  it("is the same bytes when built again", async () => {
    const first = await buildAll();
    const second = await buildAll();
    for (const id of GM_JUDGES) expect(second.get(id)).toEqual(first.get(id));
  });
});
