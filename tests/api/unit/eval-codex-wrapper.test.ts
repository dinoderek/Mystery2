import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { expect, it } from "vitest";

import { loadConfig, resolveBinding } from "../../../evaluation/core/config.ts";
import { repoRoot } from "../../../evaluation/core/judge-loader.ts";
import { runModel } from "../../../evaluation/core/runner.ts";
import { parseReply } from "../../../evaluation/playtest/lib/investigator.ts";

const STAND_IN_CODEX = `#!/usr/bin/env node
const assert = require("node:assert/strict");
const fs = require("node:fs");
const args = process.argv.slice(2);
assert.equal(args[0], "exec");
assert.equal(args[args.indexOf("--sandbox") + 1], "read-only");
assert(args.includes("--ephemeral") && args.includes("--ignore-user-config"));
assert(args.some((arg, index) => arg === "--disable" && args[index + 1] === "shell_tool"));
const instructions = args.find((arg) => arg.startsWith("model_instructions_file="));
const prompt = fs.readFileSync(instructions.slice("model_instructions_file=".length), "utf8");
assert.match(prompt, /^Play the detective/);
if (process.env.EVAL_JSON_SCHEMA_FILE) {
  assert(prompt.endsWith(fs.readFileSync(process.env.EVAL_JSON_SCHEMA_FILE, "utf8")));
}
const output = args[args.indexOf("--output-last-message") + 1];
const message = fs.readFileSync(0, "utf8");
if (message === "failure") {
  console.log(JSON.stringify({ type: "turn.failed", error: { message: "Codex failed here" } }));
  process.stdout.write("{");
  process.exit(9);
}
fs.writeFileSync(output, message);
console.log(JSON.stringify({ type: "turn.completed", usage: {
  input_tokens: 30, cached_input_tokens: 5, cache_write_input_tokens: 2, output_tokens: 11,
} }));
`;

it("runs both Codex binding contracts through the evaluation runner and reports failures", async () => {
  const root = repoRoot();
  const config = loadConfig({ root, configPath: path.join(root, "evaluation/config.codex.json") });
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "eval-codex-test-"));
  try {
    await fs.writeFile(path.join(dir, "codex"), STAND_IN_CODEX, { mode: 0o755 });
    const common = {
      systemPrompt: "Play the detective",
      env: { PATH: `${dir}${path.delimiter}${process.env.PATH ?? ""}` },
      logDir: dir,
    };
    const investigator = resolveBinding(config, "investigator", { root });
    const reply = await runModel({
      ...common,
      binding: investigator,
      step: "investigator",
      userMessage: '```json\n{"input":"search","plan":"Look around"}\n```',
      answerSchema: { type: "object" },
      parse: parseReply,
    });
    expect(reply.ok && reply.value).toEqual({ input: "search", plan: "Look around", model: investigator.model });
    expect(reply.call.tokens).toEqual({ input: 23, output: 11, cache_read: 5, cache_write: 2 });

    const narrator = resolveBinding(config, "narrator-codex", { root });
    const narration = await runModel({
      ...common,
      binding: narrator,
      step: "narration",
      env: { ...common.env, EVAL_OUTPUT_FORMAT: "text" },
      userMessage: "You step into the kitchen.",
    });
    expect(narration.ok && narration.value).toBe("You step into the kitchen.");

    const failure = await runModel({
      ...common,
      binding: { ...narrator, retries: 0 },
      step: "failure",
      userMessage: "failure",
    });
    expect(failure.ok).toBe(false);
    expect(failure.call.attempts[0]?.error).toContain("exited with code 9. stderr: Codex failed here");
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
