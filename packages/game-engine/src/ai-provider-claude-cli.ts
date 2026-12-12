// The narrator, run through the `claude` command-line client.
//
// For machines that can reach Anthropic through a logged-in Claude Code but
// not OpenRouter. Each call is one `claude --print` subprocess carrying the
// same two messages the OpenRouter provider sends, so the prompt under test is
// the production prompt. Role outputs are constrained with `--json-schema`,
// generated from the same Zod schema the role's parser uses.
//
// It runs without ANTHROPIC_API_KEY and ANTHROPIC_AUTH_TOKEN, so it always
// narrates on the CLI's own login and never silently bills an API key.
//
// The flags keep Claude Code's own system prompt, tools, MCP servers and
// settings (which include this repo's CLAUDE.md) out of the model's context,
// and the process runs outside the repo. The evaluation wrappers
// (evaluation/runtime/config/wrappers/claude-runtime.sh,
// evaluation/trace/config/wrappers/claude-trace-judge.sh and
// evaluation/playtest/wrappers/claude-investigator.sh) use the same flags.

import { spawn } from "node:child_process";
import os from "node:os";

import { roleOutputJsonSchema } from "./ai-contracts.ts";
import { buildNarrationMessages, buildRoleMessages } from "./role-request.ts";
import type {
  AICallUsage,
  AIProvider,
  AIRequestMetadata,
  AIRoleOutputRequest,
  AIRuntimeProfile,
} from "./ai-provider.ts";
import { RetriableAIError } from "./errors.ts";

export interface ClaudeCliRuntimeConfig {
  /** The `claude` executable: `CLAUDE_CLI_PATH`, else `claude` on PATH. */
  binary: string;
  timeout_ms: number;
  max_attempts: number;
  base_backoff_ms: number;
}

const ISOLATION_FLAGS = [
  "--tools",
  "",
  "--strict-mcp-config",
  "--setting-sources",
  "",
  "--no-session-persistence",
];

/** The fields of the CLI's `--output-format json` reply this module reads. */
export interface ClaudeCliReply {
  is_error?: boolean;
  result?: unknown;
  structured_output?: unknown;
  total_cost_usd?: number;
  modelUsage?: Record<string, ModelUsage>;
}

interface ModelUsage {
  inputTokens?: number;
  outputTokens?: number;
  cacheReadInputTokens?: number;
  cacheCreationInputTokens?: number;
}

interface CliCall {
  role: string;
  system: string;
  user: string;
  jsonSchema: Record<string, unknown> | null;
  /** Throws a RetriableAIError when the reply lacks what the caller needs. */
  check: (reply: ClaudeCliReply) => void;
}

export class ClaudeCliProvider implements AIProvider {
  readonly profile: AIRuntimeProfile;
  readonly #config: ClaudeCliRuntimeConfig;
  #resolvedModel: string;
  #lastUsage: AICallUsage | null = null;

  constructor(profile: AIRuntimeProfile, config: ClaudeCliRuntimeConfig) {
    this.profile = profile;
    this.#config = config;
    this.#resolvedModel = profile.model;
  }

  get resolvedModel(): string {
    return this.#resolvedModel;
  }

  get lastUsage(): AICallUsage | null {
    return this.#lastUsage;
  }

  async generateNarration(
    prompt: string,
    metadata?: AIRequestMetadata,
  ): Promise<string> {
    const reply = await this.#call(
      {
        role: "narration",
        ...buildNarrationMessages(prompt),
        jsonSchema: null,
        check: (candidate) => {
          if (typeof candidate.result !== "string" || !candidate.result.trim()) {
            throw new RetriableAIError("claude CLI returned no narration", {
              code: "CLAUDE_CLI_EMPTY_RESULT",
            });
          }
        },
      },
      metadata,
    );
    return (reply.result as string).trim();
  }

  async generateRoleOutput<T>(request: AIRoleOutputRequest<T>): Promise<T> {
    const reply = await this.#call(
      {
        role: request.role,
        ...buildRoleMessages(request),
        jsonSchema: roleOutputJsonSchema(request.role),
        check: (candidate) => {
          const output = candidate.structured_output;
          if (typeof output !== "object" || output === null || Array.isArray(output)) {
            throw new RetriableAIError(
              `claude CLI returned no structured output for ${request.role}`,
              { code: "CLAUDE_CLI_NO_STRUCTURED_OUTPUT" },
            );
          }
        },
      },
      request.metadata,
    );
    // A reply that fits the schema but breaks a rule the schema cannot express
    // (a narration of only spaces) fails here, unretried, the
    // same as an OpenRouter reply that fails its parser.
    return request.parse(reply.structured_output);
  }

  async #call(call: CliCall, metadata?: AIRequestMetadata): Promise<ClaudeCliReply> {
    // Cleared first, so a call that fails never reports the one before it.
    this.#lastUsage = null;
    const baseLogData: Record<string, unknown> = {
      request_id: metadata?.request_id ?? "untracked",
      endpoint: metadata?.endpoint ?? "unknown",
      action: metadata?.action ?? "unknown",
      game_id: metadata?.game_id ?? null,
      role: call.role,
      provider: this.profile.provider,
      model: this.profile.model,
    };

    for (let attempt = 1; attempt <= this.#config.max_attempts; attempt += 1) {
      const startedAt = Date.now();
      try {
        const reply = await runClaudeCli({
          binary: this.#config.binary,
          model: this.profile.model,
          system: call.system,
          user: call.user,
          jsonSchema: call.jsonSchema,
          timeoutMs: this.#config.timeout_ms,
        });
        call.check(reply);
        const usage = this.#recordReply(reply, attempt);
        this.#log({
          ...baseLogData,
          outcome: "success",
          attempt,
          latency_ms: Date.now() - startedAt,
          responded_model: this.#resolvedModel,
          cost_usd: usage.cost_usd,
        });
        return reply;
      } catch (error) {
        const retriable = error instanceof RetriableAIError;
        const isRetrying = retriable && attempt < this.#config.max_attempts;
        this.#log({
          ...baseLogData,
          outcome: isRetrying ? "retry" : "failure",
          attempt,
          latency_ms: Date.now() - startedAt,
          retriable,
          retriable_code: retriable ? error.details.code ?? null : null,
          error: error instanceof Error ? error.message : String(error),
        });
        if (!isRetrying) throw error;
        await sleep(backoff(this.#config.base_backoff_ms, attempt));
      }
    }

    throw new Error("claude CLI retry loop exited unexpectedly");
  }

  #recordReply(reply: ClaudeCliReply, attempts: number): AICallUsage {
    const { model, ...usage } = summarizeClaudeCliUsage(reply);
    if (model) this.#resolvedModel = model;
    this.#lastUsage = { ...usage, attempts };
    return this.#lastUsage;
  }

  #log(payload: Record<string, unknown>): void {
    console.log(
      JSON.stringify({
        ts: new Date().toISOString(),
        event: "ai.claude_cli.call",
        ...payload,
      }),
    );
  }
}

interface ClaudeCliRun {
  binary: string;
  model: string;
  system: string;
  user: string;
  jsonSchema: Record<string, unknown> | null;
  timeoutMs: number;
}

/**
 * One isolated `claude --print` call: the system prompt replaces Claude Code's
 * own, the user message goes on stdin, and the process runs outside the repo
 * in a process group of its own. A timeout, failed run, `is_error` reply or
 * output that is not JSON rejects with a RetriableAIError; a CLI that cannot be
 * started at all rejects with a plain Error. Retrying is the caller's call.
 */
function runClaudeCli(run: ClaudeCliRun): Promise<ClaudeCliReply> {
  const args = [
    "--print",
    "--model",
    run.model,
    "--output-format",
    "json",
    "--system-prompt",
    run.system,
    ...ISOLATION_FLAGS,
    ...(run.jsonSchema ? ["--json-schema", JSON.stringify(run.jsonSchema)] : []),
  ];

  return new Promise((resolve, reject) => {
    // Its own process group, so a timeout can kill everything it started:
    // CLAUDE_CLI_PATH may name a wrapper script rather than the binary.
    const child = spawn(run.binary, args, {
      cwd: os.tmpdir(),
      env: cliEnv(process.env),
      stdio: ["pipe", "pipe", "pipe"],
      detached: true,
    });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const settle = (outcome: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      outcome();
    };

    const timer = setTimeout(() => {
      killGroup(child.pid);
      settle(() =>
        reject(
          new RetriableAIError("claude CLI request timed out", {
            code: "CLAUDE_CLI_TIMEOUT",
          }),
        )
      );
    }, run.timeoutMs);

    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk: string) => {
      stderr += chunk;
    });
    // A child that exits before reading its input closes the pipe; the exit
    // code reports that failure, so the pipe error itself is not news.
    child.stdin.on("error", () => {});

    child.on("error", (error) => {
      settle(() =>
        reject(
          new Error(`Could not run the claude CLI at "${run.binary}": ${error.message}`),
        )
      );
    });

    child.on("close", (code) => {
      settle(() => {
        let reply: ClaudeCliReply | null = null;
        try {
          reply = JSON.parse(stdout) as ClaudeCliReply;
        } catch {
          // Reported below, with the exit code when there is one.
        }

        if (reply?.is_error) {
          const reason = typeof reply.result === "string" ? reply.result : "unknown error";
          reject(
            new RetriableAIError(`claude CLI reported an error: ${reason}`, {
              code: "CLAUDE_CLI_ERROR",
              stderr: stderr.slice(-500),
            }),
          );
        } else if (code !== 0) {
          reject(
            new RetriableAIError(`claude CLI exited with code ${code}`, {
              code: "CLAUDE_CLI_FAILED",
              stderr: stderr.slice(-500),
            }),
          );
        } else if (!reply) {
          reject(
            new RetriableAIError("claude CLI returned output that is not JSON", {
              code: "CLAUDE_CLI_BAD_OUTPUT",
            }),
          );
        } else {
          resolve(reply);
        }
      });
    });

    child.stdin.end(run.user);
  });
}

/**
 * The environment the CLI runs in: the server's, without the variables that
 * would make it bill an API key instead of its own login.
 */
export function cliEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const dropped = new Set(["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"]);
  return Object.fromEntries(Object.entries(env).filter(([name]) => !dropped.has(name)));
}

/**
 * What a reply cost, and which model wrote it. The CLI reports usage per model
 * id: the one that wrote the answer is the one with the most output, and its id
 * is the full name behind an alias such as "sonnet". Tokens are summed over
 * every model, as the cost is.
 */
function summarizeClaudeCliUsage(reply: ClaudeCliReply): {
  model: string | null;
  input_tokens: number;
  output_tokens: number;
  cost_usd: number | null;
} {
  const models = Object.entries(reply.modelUsage ?? {});
  models.sort(([, a], [, b]) => (b.outputTokens ?? 0) - (a.outputTokens ?? 0));

  let inputTokens = 0;
  let outputTokens = 0;
  for (const [, usage] of models) {
    inputTokens += (usage.inputTokens ?? 0) +
      (usage.cacheReadInputTokens ?? 0) +
      (usage.cacheCreationInputTokens ?? 0);
    outputTokens += usage.outputTokens ?? 0;
  }

  return {
    model: models[0]?.[0] ?? null,
    input_tokens: inputTokens,
    output_tokens: outputTokens,
    cost_usd: typeof reply.total_cost_usd === "number" ? reply.total_cost_usd : null,
  };
}

function killGroup(pid: number | undefined): void {
  if (pid === undefined) return;
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    // Already gone.
  }
}

function backoff(baseMs: number, attempt: number): number {
  return Math.min(baseMs * Math.max(1, 2 ** (attempt - 1)), 15_000);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
