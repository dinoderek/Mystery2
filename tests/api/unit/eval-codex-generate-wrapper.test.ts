import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const WRAPPER = path.join(REPO_ROOT, "evaluation/config/wrappers/codex-generate.sh");
const FIXTURE_CASE = { title: "Stand-in case" };
const tmpDirs: string[] = [];

// The subprocess exercises real workspace setup and stream extraction, without
// contacting a model. It only writes the designated artifact and fixture events.
const STAND_IN_CODEX = `#!/usr/bin/env node
const fs = require("node:fs");
const args = process.argv.slice(2);
fs.writeFileSync("codex-args.json", JSON.stringify(args));
fs.copyFileSync("prompts/generator-prompt.md", "prompt-seen-by-agent.md");
if (fs.existsSync("case.json")) fs.copyFileSync("case.json", "seen-by-agent-case.json");
const stage = JSON.parse(fs.readFileSync("generation-stage.json", "utf8"));
if (!process.env.STUB_SKIP_OUTPUT) fs.writeFileSync(stage.output_file, process.env.STUB_OUTPUT);
const answerAt = args.indexOf("--output-last-message");
fs.writeFileSync(args[answerAt + 1], process.env.STUB_REPLY || "A summary, not the JSON artifact.");
process.stdout.write(process.env.STUB_EVENTS);
process.stderr.write(process.env.STUB_STDERR || "");
process.exit(Number(process.env.STUB_EXIT || "0"));
`;

afterEach(async () => {
  await Promise.all(tmpDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
});

interface WrapperOptions {
  effort?: string;
  userMessage?: unknown;
  events?: unknown[];
  rawOutput?: string;
  skipOutput?: boolean;
  reply?: string;
  exitCode?: number;
  existingWorkspace?: boolean;
  stderr?: string;
}

async function runWrapper(options: WrapperOptions = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "codex-generate-wrapper-"));
  tmpDirs.push(dir);
  const binDir = path.join(dir, "bin");
  const runDir = path.join(dir, "run");
  await fs.mkdir(binDir);
  await fs.writeFile(path.join(binDir, "codex"), STAND_IN_CODEX, { mode: 0o755 });
  const prompt = "Rendered generation prompt: follow this exact stage contract.";
  const promptFile = path.join(dir, "prompt.md");
  const userFile = path.join(dir, "user.json");
  await fs.writeFile(promptFile, prompt);
  await fs.writeFile(userFile, JSON.stringify(options.userMessage ?? { story_brief: {} }));
  if (options.existingWorkspace) {
    await fs.mkdir(path.join(runDir, "generator"), { recursive: true });
    await fs.writeFile(path.join(runDir, "generator", "prior-attempt.txt"), "Keep this attempt");
  }
  const streamFile = path.join(runDir, "logs", "generate.stream.jsonl");
  const result = spawnSync("bash", [WRAPPER, promptFile, userFile, ...(options.effort ? [options.effort] : [])], {
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: `${binDir}${path.delimiter}${process.env.PATH ?? ""}`,
      EVAL_MODEL: "stand-in-model",
      EVAL_RUN_DIR: runDir,
      EVAL_STREAM_FILE: streamFile,
      STUB_OUTPUT: options.rawOutput ?? JSON.stringify(FIXTURE_CASE),
      STUB_SKIP_OUTPUT: options.skipOutput ? "1" : "",
      STUB_REPLY: options.reply ?? "",
      STUB_EVENTS: `${(options.events ?? []).map((event) => JSON.stringify(event)).join("\n")}\n`,
      STUB_EXIT: String(options.exitCode ?? 0),
      STUB_STDERR: options.stderr ?? "",
    },
  });
  const workspaceName = (await fs.readdir(runDir)).find((name) => options.existingWorkspace ? name.startsWith("generator-retry-") : name === "generator");
  return { result, workspace: path.join(runDir, workspaceName!), streamFile, runDir, prompt };
}

async function readJson(file: string) {
  return JSON.parse(await fs.readFile(file, "utf8"));
}

function flagValues(args: readonly string[], flag: string): string[] {
  return args.flatMap((arg, i) => arg === flag ? [args[i + 1]] : []);
}

describe("codex-generate.sh wrapper", () => {
  it("enables local workspace tools while isolating settings, services and network", async () => {
    const { result, workspace, prompt } = await runWrapper();
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({ result: JSON.stringify(FIXTURE_CASE, null, 2) + "\n", total_cost_usd: null });
    const args = await readJson(path.join(workspace, "codex-args.json")) as string[];
    expect(args[0]).toBe("exec");
    expect(flagValues(args, "--model")).toEqual(["stand-in-model"]);
    expect(flagValues(args, "--sandbox")).toEqual(["workspace-write"]);
    expect(args).toEqual(expect.arrayContaining(["--ephemeral", "--ignore-user-config", "--ignore-rules", "--skip-git-repo-check"]));
    expect(flagValues(args, "--disable")).toEqual(expect.arrayContaining(["apps", "plugins", "hooks", "multi_agent", "multi_agent_v2", "browser_use", "computer_use"]));
    expect(flagValues(args, "--disable")).not.toContain("shell_tool");
    expect(flagValues(args, "-c")).toEqual(expect.arrayContaining([
      'approval_policy="never"', 'web_search="disabled"', "sandbox_workspace_write.network_access=false",
      "project_doc_max_bytes=0", 'model_reasoning_effort="high"',
      `model_instructions_file=${workspace}/codex-instructions.md`, `sqlite_home=${workspace}`,
    ]));
    expect(await fs.readFile(path.join(workspace, "prompt-seen-by-agent.md"), "utf8")).toBe(prompt);
    expect(await fs.readFile(path.join(workspace, "codex-instructions.md"), "utf8")).toContain("Use local shell commands and apply_patch");
  });

  it("normalizes all completed turns' usage without inventing a dollar cost", async () => {
    const events = [
      { type: "thread.started", thread_id: "test" },
      { type: "turn.completed", usage: { input_tokens: 100, cached_input_tokens: 30, cache_write_input_tokens: 10, output_tokens: 20 } },
      { type: "turn.completed", usage: { input_tokens: 50, cached_input_tokens: 5, output_tokens: 7 } },
    ];
    const { result, streamFile, workspace } = await runWrapper({ events, effort: "medium" });
    expect(result.status, result.stderr).toBe(0);
    const args = await readJson(path.join(workspace, "codex-args.json")) as string[];
    expect(flagValues(args, "-c")).toContain('model_reasoning_effort="medium"');
    const usage = { input_tokens: 105, output_tokens: 27, cache_read_input_tokens: 35, cache_creation_input_tokens: 10 };
    expect(JSON.parse(result.stdout)).toMatchObject({ total_cost_usd: null, usage });
    const stream = (await fs.readFile(streamFile, "utf8")).trim().split("\n").filter(Boolean).map((line) => JSON.parse(line));
    expect(stream.slice(0, events.length)).toEqual(events);
    expect(stream.at(-1)).toEqual({ type: "result", total_cost_usd: null, usage });
  });

  it.each(["plan", "review"])("returns a %s artifact and excludes the full-case instructions", async (outputKind) => {
    const message = {
      generation_stage: { role: "reviewer", output_kind: outputKind, output_file: "artifact.json" },
      collaboration: { blueprint: { title: "Prior case" }, plans: [] },
    };
    const { result, workspace } = await runWrapper({ userMessage: message, rawOutput: '{"findings":[]}' });
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(JSON.parse(result.stdout).result)).toEqual({ findings: [] });
    expect(await readJson(path.join(workspace, "brief.json"))).toEqual(message);
    const protocol = await fs.readFile(path.join(workspace, "codex-instructions.md"), "utf8");
    expect(protocol).toContain("The detective is the human player");
    expect(protocol).not.toContain("Fix every fault it names");
    await expect(fs.access(path.join(workspace, "case.json"))).rejects.toThrow();
  });

  it("seeds baseline repairs and preserves earlier workspaces on a retry", async () => {
    const { result, workspace, runDir } = await runWrapper({
      existingWorkspace: true,
      userMessage: { story_brief: { brief: "Rosette" }, repair: { blueprint: { title: "Earlier" }, reports: ["Weak clue"] } },
    });
    expect(result.status, result.stderr).toBe(0);
    expect(path.basename(workspace)).toMatch(/^generator-retry-/);
    expect(await fs.readFile(path.join(runDir, "generator", "prior-attempt.txt"), "utf8")).toBe("Keep this attempt");
    expect(await readJson(path.join(workspace, "seen-by-agent-case.json"))).toEqual({ title: "Earlier" });
    expect(await readJson(path.join(workspace, "repair.json"))).toEqual({ reports: ["Weak clue"] });
  });

  it("retains usage and reports a failed Codex process without accepting its artifact", async () => {
    const { result, streamFile } = await runWrapper({
      exitCode: 7,
      events: [
        { type: "turn.completed", usage: { input_tokens: 100, output_tokens: 4 } },
        { type: "turn.failed", error: { message: "Stand-in model failure" } },
      ],
    });
    expect(result.status).toBe(7);
    expect(result.stderr).toContain("Stand-in model failure");
    expect(result.stdout).toBe("");
    expect(await fs.readFile(streamFile, "utf8")).toContain('"input_tokens":100,"output_tokens":4');
  });

  it("fails if no output file was written, even if the final chat answer exists", async () => {
    const { result } = await runWrapper({ skipOutput: true, reply: JSON.stringify(FIXTURE_CASE) });
    expect(result.status).toBe(3);
    expect(result.stderr).toContain("agent did not produce case.json");
  });

  it("keeps a JSON reply for an opted-in coordinator plan with no output file", async () => {
    const plan = { disposition: "blocked", reason: "The proof is absent from the lock." };
    const { result, workspace } = await runWrapper({
      skipOutput: true, reply: JSON.stringify(plan),
      userMessage: {
        generation_stage: { role: "repair-coordinator", output_kind: "plan", output_file: "artifact.json", accept_reply: true },
      },
    });
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(JSON.parse(result.stdout).result)).toEqual(plan);
    expect(await readJson(path.join(workspace, "artifact.json"))).toEqual(plan);
  });

  it("surfaces startup diagnostics when Codex fails before emitting a stream error", async () => {
    const { result } = await runWrapper({
      exitCode: 1, skipOutput: true,
      stderr: "Error: failed to initialize in-process app-server client: Read-only file system (os error 30)",
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("failed to initialize in-process app-server client");
    expect(result.stderr).toContain("Read-only file system");
  });

  it("leaves invalid artifact JSON for the coordinator's normal parse failure", async () => {
    const { result } = await runWrapper({ rawOutput: "unfinished JSON" });
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout).result).toBe("unfinished JSON");
  });

  it("does not report malformed or missing token counts as measured zeroes", async () => {
    const { result } = await runWrapper({ events: [{ type: "turn.completed", usage: { input_tokens: 3, cached_input_tokens: 9 } }] });
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout)).not.toHaveProperty("usage");
  });
});
