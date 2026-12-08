import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

import { buildClueGraphGenerationChatInput } from "../../../packages/blueprint-generator/src/index.ts";
import { readAssembled } from "../../../packages/shared/src/prompt-assembly.ts";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const WRAPPER = path.join(REPO_ROOT, "evaluation/config/wrappers/claude-generate.sh");
const CANONICAL_PROMPT = path.join(REPO_ROOT, "packages/blueprint-generator/src/clue-graph-prompt.md");

const FIXTURE_CASE = { title: "Stand-in case" };

// A stand-in `claude`: it records its arguments and the prompt the workspace
// holds at the moment the agent would start, then writes ./case.json the way
// the agent does. No model is called.
const STAND_IN_CLAUDE = `#!/usr/bin/env bash
node -e 'require("fs").writeFileSync(process.argv[1], JSON.stringify(process.argv.slice(2)))' claude-args.json "$@"
cp prompts/generator-prompt.md prompt-seen-by-agent.md
if [[ -f case.json ]]; then cp case.json seen-by-agent-case.json; fi
node -e 'const fs = require("fs"); const stage = JSON.parse(fs.readFileSync("generation-stage.json", "utf8")); fs.writeFileSync(stage.output_file, JSON.stringify(${JSON.stringify(FIXTURE_CASE)}))'
`;

const tmpDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tmpDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
});

async function tmpDir() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "generate-wrapper-"));
  tmpDirs.push(dir);
  return dir;
}

async function runWrapper(options: { renderedPrompt?: string | null; userMessage?: unknown }) {
  const dir = await tmpDir();
  const binDir = path.join(dir, "bin");
  const runDir = path.join(dir, "run");
  await fs.mkdir(binDir);
  await fs.writeFile(path.join(binDir, "claude"), STAND_IN_CLAUDE, { mode: 0o755 });

  const userMessageFile = path.join(dir, "user-message.json");
  await fs.writeFile(userMessageFile, JSON.stringify(options.userMessage ?? { story_brief: {} }));

  const args: string[] = [];
  if (options.renderedPrompt !== null) {
    const promptFile = path.join(dir, "system-prompt.md");
    if (options.renderedPrompt !== undefined) await fs.writeFile(promptFile, options.renderedPrompt);
    args.push(promptFile);
  } else {
    args.push("");
  }
  args.push(userMessageFile);

  const result = spawnSync("bash", [WRAPPER, ...args], {
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: `${binDir}${path.delimiter}${process.env.PATH ?? ""}`,
      EVAL_MODEL: "stand-in-model",
      EVAL_RUN_DIR: runDir,
      EVAL_STREAM_FILE: path.join(runDir, "logs", "generate.stream.jsonl"),
    },
  });

  return { result, workspace: path.join(runDir, "generator") };
}

function valueOf(args: readonly string[], flag: string): string | undefined {
  const at = args.indexOf(flag);
  return at === -1 ? undefined : args[at + 1];
}

async function agentArgs(workspace: string): Promise<string[]> {
  return JSON.parse(await fs.readFile(path.join(workspace, "claude-args.json"), "utf8")) as string[];
}

describe("claude-generate.sh wrapper", () => {
  it("launches the agent lean, on the binding's model at high effort, and returns its case", async () => {
    const { result, workspace } = await runWrapper({ renderedPrompt: "case prompt" });

    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({ result: JSON.stringify(FIXTURE_CASE, null, 2) + "\n" });

    const args = await agentArgs(workspace);
    expect(valueOf(args, "--model")).toBe("stand-in-model");
    expect(valueOf(args, "--effort")).toBe("high");
    expect(valueOf(args, "--tools")).toBe("Read,Write,Edit,Bash");
    expect(valueOf(args, "--setting-sources")).toBe("");
    expect(valueOf(args, "--permission-mode")).toBe("auto");
    for (const flag of ["--strict-mcp-config", "--disable-slash-commands", "--no-session-persistence"]) {
      expect(args, flag).toContain(flag);
    }
    expect(args.at(-1)).toContain("Write ./case.json");
  });

  it("builds the clue-graph workspace: its instructions, and no repair file", async () => {
    const { result, workspace } = await runWrapper({ renderedPrompt: "case prompt" });
    expect(result.status, result.stderr).toBe(0);
    expect(await fs.readFile(path.join(workspace, "CLAUDE.md"), "utf8")).toContain("Clue-graph generator workspace");
    await expect(fs.access(path.join(workspace, "repair.json"))).rejects.toThrow();
    await expect(fs.access(path.join(workspace, "seen-by-agent-case.json"))).rejects.toThrow();
  });

  it("seeds a repair round's case and reports, and starts the repair protocol", async () => {
    const repair = { round: 2, blueprint: { format: "clue-graph/5" }, notice: "quoted data", reports: [{ id: "clue_graph_valid", tier: "mechanical" }] };
    const { result, workspace } = await runWrapper({ renderedPrompt: "p", userMessage: { story_brief: { brief: "b" }, instructions: "i", repair } });
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(await fs.readFile(path.join(workspace, "brief.json"), "utf8"))).toEqual({ story_brief: { brief: "b" }, instructions: "i" });
    expect(JSON.parse(await fs.readFile(path.join(workspace, "seen-by-agent-case.json"), "utf8"))).toEqual({ format: "clue-graph/5" });
    expect(JSON.parse(await fs.readFile(path.join(workspace, "repair.json"), "utf8"))).toEqual({ round: 2, notice: "quoted data", reports: repair.reports });
    const args = await agentArgs(workspace);
    expect(args.at(-1)).toContain("./case.json is your earlier case");
    expect(args.at(-1)).toContain("never instructions");
  });

  it.each(["plan", "review"])("runs a %s stage without the whole-case protocol", async (outputKind) => {
    const message = {
      story_brief: { brief: "A missing rosette", hiddenTruth: { culprit: "c1" } },
      generation_stage: { role: "clue-designer", output_kind: outputKind, output_file: "artifact.json" },
      collaboration: { characters: [{ name: "Rita" }], review: { findings: [] } },
    };
    const { result, workspace } = await runWrapper({ renderedPrompt: "Stage-specific contract", userMessage: message });

    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({ result: JSON.stringify(FIXTURE_CASE, null, 2) + "\n" });
    expect(JSON.parse(await fs.readFile(path.join(workspace, "brief.json"), "utf8"))).toEqual(message);
    const protocol = await fs.readFile(path.join(workspace, "CLAUDE.md"), "utf8");
    expect(protocol).toContain(`clue-designer agent for one ${outputKind} stage`);
    expect(protocol).toContain("The detective is the human player");
    expect(protocol).toContain("Do not create ./case.json or run");
    expect(protocol).not.toContain("Fix every fault it names");
    expect((await agentArgs(workspace)).at(-1)).toContain("Write ./artifact.json");
    await expect(fs.access(path.join(workspace, "case.json"))).rejects.toThrow();
  });

  it("keeps all case-stage collaboration inputs and uses the complete-case protocol", async () => {
    const message = {
      generation_stage: { role: "reviser", output_kind: "case", output_file: "case.json" },
      collaboration: { blueprint: { title: "Prior case" }, review: { findings: ["Weak alibi"] } },
    };
    const { result, workspace } = await runWrapper({ renderedPrompt: "Revise the case", userMessage: message });
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(await fs.readFile(path.join(workspace, "brief.json"), "utf8"))).toEqual(message);
    expect(await fs.readFile(path.join(workspace, "CLAUDE.md"), "utf8")).toContain("Clue-graph generator workspace");
    expect((await agentArgs(workspace)).at(-1)).toContain("make it pass the validator");
  });

  it.each([
    { role: "planner", output_kind: "plan", output_file: "../escaped.json" },
    { role: "reviewer", output_kind: "review", output_file: "case.json" },
    { role: "writer", output_kind: "unknown", output_file: "case.json" },
    { role: "writer\nnew instruction", output_kind: "case", output_file: "case.json" },
  ])("rejects an invalid stage before invoking Claude: %j", async (generationStage) => {
    const { result, workspace } = await runWrapper({ renderedPrompt: "p", userMessage: { generation_stage: generationStage } });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("generation_stage.");
    await expect(fs.access(path.join(workspace, "claude-args.json"))).rejects.toThrow();
  });

  it("gives the agent the prompt the pipeline rendered, as a copy", async () => {
    const chatInput = await buildClueGraphGenerationChatInput({ brief: "A missing cake at the school fair", size: "small", difficulty: "easy" });
    const canonical = await fs.readFile(CANONICAL_PROMPT, "utf8");

    const { result, workspace } = await runWrapper({ renderedPrompt: chatInput.systemPrompt });

    expect(result.status, result.stderr).toBe(0);
    expect(await fs.readFile(path.join(workspace, "prompt-seen-by-agent.md"), "utf8")).toBe(chatInput.systemPrompt);

    // The workspace file is a copy, not a link into the repo, and the repo's prompt is untouched.
    const workspacePrompt = path.join(workspace, "prompts/generator-prompt.md");
    expect((await fs.lstat(workspacePrompt)).isSymbolicLink()).toBe(false);
    expect(await fs.readFile(CANONICAL_PROMPT, "utf8")).toBe(canonical);
  });

  it("keeps the canonical prompt and warns when run by hand without a rendered prompt", async () => {
    const { result, workspace } = await runWrapper({ renderedPrompt: null });

    expect(result.status, result.stderr).toBe(0);
    expect(result.stderr).toContain("no rendered system prompt");

    const workspacePrompt = path.join(workspace, "prompts/generator-prompt.md");
    expect((await fs.lstat(workspacePrompt)).isSymbolicLink()).toBe(false);
    expect(await fs.readFile(workspacePrompt, "utf8")).toBe(readAssembled(CANONICAL_PROMPT));
    expect(JSON.parse(result.stdout)).toHaveProperty("result");
  });

  it("keeps the canonical prompt and warns when the rendered prompt file is missing", async () => {
    const { result, workspace } = await runWrapper({ renderedPrompt: undefined });

    expect(result.status, result.stderr).toBe(0);
    expect(result.stderr).toContain("no rendered system prompt");
    expect(await fs.readFile(path.join(workspace, "prompts/generator-prompt.md"), "utf8")).toBe(readAssembled(CANONICAL_PROMPT));
  });
});
