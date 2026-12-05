/**
 * The model runner: the one way evaluation code makes a model call.
 *
 * A call names a resolved binding (`config.ts`), a system prompt and a user
 * message. The runner writes both to files in the call's log folder, starts
 * the binding's wrapper with their paths, enforces the timeout, reads the
 * answer from stdout and retries on a non-zero exit, a timeout, output that is
 * not JSON, or an answer the caller's `parse` rejects. It never throws for a
 * failed call: it returns `ok: false` with every attempt recorded. The one
 * exception is the login's usage limit (`usage-limit.ts`): no retry would
 * succeed and the failure is not the call's, so it throws `UsageLimitError`.
 *
 * A caller that keeps finished calls passes a `memo`: a call it already holds,
 * by prompt hash, is answered from it with no wrapper started, and each call
 * made is handed to it when it finishes.
 *
 * The wrapper's environment adds:
 *
 * - `EVAL_MODEL`: the binding's model, when it has one. A wrapper passes it to
 *   its CLI instead of naming a model itself.
 * - `EVAL_STREAM_FILE`: where the wrapper may stream its CLI's events, one JSON
 *   object per line, for the live progress digest (`progress.ts`) and for a
 *   caller's `onAnswering` (`answer-start.ts`).
 * - `EVAL_JSON_SCHEMA_FILE`: for a call with an `answerSchema`, the JSON Schema
 *   its answer must match, written as `<step>.schema.json`. A wrapper whose CLI
 *   can hold its answer to a schema passes it on, so the answer is always
 *   well-formed JSON; the caller's `parse` still checks it.
 *
 * Each attempt leaves `<step>.attempt-<n>.stdout.log`, `.stderr.log` and
 * `.invocation.json` in the log folder, written as the wrapper runs.
 *
 * Cost is read from `total_cost_usd` at the top of the wrapper's JSON stdout,
 * where the Claude CLI's `--output-format json` envelope puts it, else from the
 * last `result` event in the attempt's stream file, where `--output-format
 * stream-json` puts it. A wrapper whose CLI reports neither records null.
 *
 * Tokens are read the same way, from the `usage` object beside the cost:
 * `input_tokens`, `output_tokens`, `cache_read_input_tokens` and
 * `cache_creation_input_tokens`, all four non-negative integers. Any other
 * shape records null. A failed attempt keeps what it reported, as it keeps its
 * cost; a call's tokens are its attempts' summed, null when none reported any.
 *
 * Each wrapper runs in its own process group, so a timeout kills the CLI it
 * started too. While any wrapper runs, an interrupt (SIGINT, SIGTERM, SIGHUP)
 * or the process exiting kills every running group first; the signal is then
 * raised again.
 */

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createWriteStream, readFileSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { performance } from "node:perf_hooks";

import { watchAnswerStart } from "./answer-start.ts";
import type { ResolvedBinding } from "./config.ts";
import { UsageLimitError } from "./errors.ts";
import { sumTokens, type Attempt, type ModelCall, type Tokens } from "./result.ts";
import { usageLimitMessage } from "./usage-limit.ts";

export interface ModelCallRequest<T> {
  binding: ResolvedBinding;
  /** Names this call's files in `logDir`, e.g. `judge-fairness`. */
  step: string;
  systemPrompt: string;
  userMessage: string;
  logDir: string;
  /**
   * Turns the answer into the caller's value. Throwing rejects the answer and
   * the attempt is retried, with the error's message recorded.
   */
  parse?: (answer: string) => T;
  /** `json` (the default): stdout must be JSON. `text`: stdout is the answer as it is. */
  output?: "json" | "text";
  /** Added to the wrapper's environment. Only the names are logged, never the values. */
  env?: Record<string, string>;
  /** Finished calls the caller keeps; see the file's header. */
  memo?: CallMemo;
  /** The JSON Schema the answer must match, handed to the wrapper (see the file's header). Not part of the prompt hash. */
  answerSchema?: Record<string, unknown>;
  /** Called when an attempt's stream first shows the model answering, so its prompt is cached (`answer-start.ts`). */
  onAnswering?: () => void;
}

/** A call that ran to its end: its answer, or why every attempt failed. */
export type FinishedCall = { ok: true; answer: string; call: ModelCall } | { ok: false; error: string; call: ModelCall };

/** Where a caller keeps finished calls, by the SHA-256 of their prompt (`promptSha256`). */
export interface CallMemo {
  /** The finished call with this prompt, or null when there is none. */
  recall(promptSha256: string): FinishedCall | null;
  /** Called once a call has finished; never for one stopped by the usage limit. */
  keep(promptSha256: string, finished: FinishedCall): void;
}

export type ModelCallResult<T> =
  | { ok: true; answer: string; value: T; call: ModelCall }
  | { ok: false; error: string; call: ModelCall };

/** SHA-256 of the system prompt, a NUL byte and the user message. */
export function promptSha256(systemPrompt: string, userMessage: string): string {
  return createHash("sha256").update(systemPrompt).update("\0").update(userMessage).digest("hex");
}

/** What the CLI reported about one attempt's use. */
interface Reported {
  costUsd: number | null;
  tokens: Tokens | null;
}

const NOTHING_REPORTED: Reported = { costUsd: null, tokens: null };

class AttemptFailure extends Error {
  readonly outcome: Exclude<Attempt["outcome"], "ok">;
  readonly costUsd: number | null;
  readonly tokens: Tokens | null;

  constructor(outcome: Exclude<Attempt["outcome"], "ok">, message: string, reported: Reported = NOTHING_REPORTED) {
    super(message);
    this.outcome = outcome;
    this.costUsd = reported.costUsd;
    this.tokens = reported.tokens;
  }
}

interface Spawned {
  exitCode: number | null;
  timedOut: boolean;
  stdout: string;
  stderr: string;
  spawnError: Error | null;
}

function closeStream(stream: NodeJS.WritableStream): Promise<void> {
  return new Promise((resolve) => stream.end(resolve));
}

/** Kills the wrapper and everything it started: wrappers run their CLI as a child. */
function killGroup(pid: number | undefined): void {
  if (pid === undefined) return;
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    // Already gone.
  }
}

const liveGroups = new Set<number>();
const STOP_SIGNALS: readonly NodeJS.Signals[] = ["SIGINT", "SIGTERM", "SIGHUP"];

function killLiveGroups(): void {
  for (const pid of liveGroups) killGroup(pid);
  liveGroups.clear();
}

function onStopSignal(signal: NodeJS.Signals): void {
  killLiveGroups();
  releaseSignals();
  process.kill(process.pid, signal);
}

function releaseSignals(): void {
  for (const signal of STOP_SIGNALS) process.off(signal, onStopSignal);
  process.off("exit", killLiveGroups);
}

function holdGroup(pid: number | undefined): void {
  if (pid === undefined) return;
  if (liveGroups.size === 0) {
    for (const signal of STOP_SIGNALS) process.on(signal, onStopSignal);
    process.on("exit", killLiveGroups);
  }
  liveGroups.add(pid);
}

function releaseGroup(pid: number | undefined): void {
  if (pid === undefined || !liveGroups.delete(pid)) return;
  if (liveGroups.size === 0) releaseSignals();
}

async function startWrapper(
  binding: ResolvedBinding,
  args: string[],
  env: NodeJS.ProcessEnv,
  logStem: string,
): Promise<Spawned> {
  const stdoutLog = createWriteStream(`${logStem}.stdout.log`);
  const stderrLog = createWriteStream(`${logStem}.stderr.log`);
  const stdout: Buffer[] = [];
  const stderr: Buffer[] = [];
  const outcome = await new Promise<Omit<Spawned, "stdout" | "stderr">>((resolve) => {
    let timedOut = false;
    const child = spawn(binding.command, args, { stdio: ["ignore", "pipe", "pipe"], env, detached: true });
    holdGroup(child.pid);
    const timer = setTimeout(() => {
      timedOut = true;
      killGroup(child.pid);
    }, binding.timeout_ms);
    child.stdout.on("data", (chunk: Buffer) => {
      stdout.push(chunk);
      stdoutLog.write(chunk);
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr.push(chunk);
      stderrLog.write(chunk);
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      releaseGroup(child.pid);
      resolve({ exitCode: null, timedOut, spawnError: error });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      releaseGroup(child.pid);
      resolve({ exitCode: code, timedOut, spawnError: null });
    });
  });
  await Promise.all([closeStream(stdoutLog), closeStream(stderrLog)]);
  return {
    ...outcome,
    stdout: Buffer.concat(stdout).toString("utf8").trim(),
    stderr: Buffer.concat(stderr).toString("utf8"),
  };
}

function walk(value: unknown, dotted: string): unknown {
  let cursor = value;
  for (const part of dotted.split(".").filter(Boolean)) {
    if (!cursor || typeof cursor !== "object" || !(part in cursor)) return undefined;
    cursor = (cursor as Record<string, unknown>)[part];
  }
  return cursor;
}

function reportedCost(parsed: unknown): number | null {
  const cost = walk(parsed, "total_cost_usd");
  return typeof cost === "number" && Number.isFinite(cost) && cost >= 0 ? cost : null;
}

function count(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null;
}

/** The Claude CLI's `usage` object at the top of `parsed`, or null unless all four counts are there. */
function reportedTokens(parsed: unknown): Tokens | null {
  const usage = walk(parsed, "usage");
  if (!usage || typeof usage !== "object") return null;
  const record = usage as Record<string, unknown>;
  const input = count(record.input_tokens);
  const output = count(record.output_tokens);
  const cacheRead = count(record.cache_read_input_tokens);
  const cacheWrite = count(record.cache_creation_input_tokens);
  if (input === null || output === null || cacheRead === null || cacheWrite === null) return null;
  return { input, output, cache_read: cacheRead, cache_write: cacheWrite };
}

function reported(parsed: unknown): Reported {
  return { costUsd: reportedCost(parsed), tokens: reportedTokens(parsed) };
}

function readOrEmpty(file: string): string {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return "";
  }
}

/** What the last `result` event of a stream file reports, or nothing. */
function streamedReport(streamFile: string): Reported {
  let lines: string[];
  try {
    lines = readFileSync(streamFile, "utf8").trim().split("\n").reverse();
  } catch {
    return NOTHING_REPORTED;
  }
  for (const line of lines) {
    try {
      const event = JSON.parse(line);
      if (event?.type === "result") return reported(event);
    } catch {
      // A partial or non-JSON line: keep looking.
    }
  }
  return NOTHING_REPORTED;
}

/** What stdout reports, each part falling back to the stream file's when stdout has none. */
function withStream(fromStdout: Reported, streamFile: string): Reported {
  if (fromStdout.costUsd !== null && fromStdout.tokens !== null) return fromStdout;
  const streamed = streamedReport(streamFile);
  return { costUsd: fromStdout.costUsd ?? streamed.costUsd, tokens: fromStdout.tokens ?? streamed.tokens };
}

/** The answer in the wrapper's stdout, and the cost and tokens it reports. Throws an `AttemptFailure`. */
function readAnswer(binding: ResolvedBinding, run: Spawned, output: "json" | "text"): { answer: string } & Reported {
  if (run.spawnError) throw new AttemptFailure("exit", `could not start ${binding.command}: ${run.spawnError.message}`);
  if (run.timedOut) throw new AttemptFailure("timeout", `timed out after ${binding.timeout_ms}ms`);
  if (run.exitCode !== 0) {
    throw new AttemptFailure("exit", `exited with code ${run.exitCode}. stderr: ${run.stderr.slice(0, 1000)}`);
  }
  if (output === "text") return { answer: run.stdout, ...NOTHING_REPORTED };
  let parsed: unknown;
  try {
    parsed = JSON.parse(run.stdout);
  } catch {
    throw new AttemptFailure("not_json", `stdout is not JSON. First 500 chars: ${run.stdout.slice(0, 500)}`);
  }
  const fromStdout = reported(parsed);
  if (binding.extract_path === null) return { answer: run.stdout, ...fromStdout };
  const answer = walk(parsed, binding.extract_path);
  if (typeof answer !== "string") {
    const why = answer === undefined ? "not found" : "not a string";
    throw new AttemptFailure("not_json", `extract_path "${binding.extract_path}" ${why} in stdout JSON`, fromStdout);
  }
  return { answer, ...fromStdout };
}

async function writeInvocation(file: string, record: Record<string, unknown>): Promise<void> {
  await fs.writeFile(file, `${JSON.stringify(record, null, 2)}\n`, "utf8");
}

interface AttemptContext<T> {
  request: ModelCallRequest<T>;
  args: string[];
  promptFiles: { system: string; user: string; schema: string | null };
}

async function runAttempt<T>(
  { request, args, promptFiles }: AttemptContext<T>,
  attempt: number,
): Promise<{ record: Attempt; answer?: string; value?: T; usageLimit?: string }> {
  const { binding, logDir, step } = request;
  const logStem = path.join(logDir, `${step}.attempt-${attempt}`);
  const streamFile = `${logStem}.stream.jsonl`;
  const env: NodeJS.ProcessEnv = { ...process.env, ...request.env, EVAL_STREAM_FILE: streamFile };
  if (binding.model) env.EVAL_MODEL = binding.model;
  else delete env.EVAL_MODEL;
  if (promptFiles.schema) env.EVAL_JSON_SCHEMA_FILE = promptFiles.schema;
  else delete env.EVAL_JSON_SCHEMA_FILE;

  const startedAt = performance.now();
  const stopWatching = request.onAnswering ? watchAnswerStart(streamFile, request.onAnswering) : () => {};
  const run = await startWrapper(binding, args, env, logStem).finally(stopWatching);
  const durationMs = Math.round(performance.now() - startedAt);
  await writeInvocation(`${logStem}.invocation.json`, {
    binding: binding.name,
    command: binding.command,
    args,
    model: binding.model,
    env_added: Object.keys(request.env ?? {}),
    exit_code: run.exitCode,
    timed_out: run.timedOut,
    duration_ms: durationMs,
    system_prompt_file: promptFiles.system,
    user_message_file: promptFiles.user,
    json_schema_file: promptFiles.schema,
    stream_file: streamFile,
  });

  try {
    const read = readAnswer(binding, run, request.output ?? "json");
    const { costUsd, tokens } = withStream(read, streamFile);
    let value: T;
    try {
      value = request.parse ? request.parse(read.answer) : (read.answer as T);
    } catch (error) {
      throw new AttemptFailure("invalid", (error as Error).message ?? String(error), { costUsd, tokens });
    }
    return { record: { attempt, outcome: "ok", duration_ms: durationMs, cost_usd: costUsd, tokens }, answer: read.answer, value };
  } catch (error) {
    if (!(error instanceof AttemptFailure)) throw error;
    const { costUsd, tokens } = withStream(error, streamFile);
    const usageLimit = usageLimitMessage({ stdout: run.stdout, stderr: run.stderr, stream: readOrEmpty(streamFile) });
    return {
      ...(usageLimit ? { usageLimit } : {}),
      record: {
        attempt,
        outcome: error.outcome,
        duration_ms: durationMs,
        cost_usd: costUsd,
        tokens,
        error: error.message.slice(0, 500),
      },
    };
  }
}

function totalCost(attempts: readonly Attempt[]): number | null {
  const costs = attempts.map((attempt) => attempt.cost_usd).filter((cost): cost is number => cost !== null);
  return costs.length === 0 ? null : costs.reduce((sum, cost) => sum + cost, 0);
}

/** A kept call as this request's result; null when its answer no longer parses, so it is made again. */
function recalled<T>(request: ModelCallRequest<T>, finished: FinishedCall): ModelCallResult<T> | null {
  if (!finished.ok) return finished;
  try {
    const value = request.parse ? request.parse(finished.answer) : (finished.answer as T);
    return { ok: true, answer: finished.answer, value, call: finished.call };
  } catch {
    return null;
  }
}

/** Makes one model call through its binding's wrapper, with the binding's retries. */
export async function runModel<T = string>(request: ModelCallRequest<T>): Promise<ModelCallResult<T>> {
  const { binding, logDir, step, systemPrompt, userMessage } = request;
  const promptHash = promptSha256(systemPrompt, userMessage);
  const kept = request.memo?.recall(promptHash);
  const answered = kept ? recalled(request, kept) : null;
  if (answered) return answered;
  await fs.mkdir(logDir, { recursive: true });
  const promptFiles = {
    system: path.join(logDir, `${step}.system.txt`),
    user: path.join(logDir, `${step}.user.txt`),
    schema: request.answerSchema ? path.join(logDir, `${step}.schema.json`) : null,
  };
  await fs.writeFile(promptFiles.system, systemPrompt, "utf8");
  await fs.writeFile(promptFiles.user, userMessage, "utf8");
  if (promptFiles.schema) await fs.writeFile(promptFiles.schema, `${JSON.stringify(request.answerSchema, null, 2)}\n`, "utf8");
  const args = binding.args.map((arg) =>
    arg.replaceAll("{{system_prompt_file}}", promptFiles.system).replaceAll("{{user_message_file}}", promptFiles.user),
  );

  const startedAt = performance.now();
  const attempts: Attempt[] = [];
  const context: AttemptContext<T> = { request, args, promptFiles };
  let success: { answer: string; value: T } | null = null;
  for (let attempt = 1; attempt <= 1 + binding.retries && !success; attempt += 1) {
    const outcome = await runAttempt(context, attempt);
    if (outcome.usageLimit) throw new UsageLimitError(binding.name, outcome.usageLimit);
    attempts.push(outcome.record);
    if (outcome.record.outcome === "ok") success = { answer: outcome.answer as string, value: outcome.value as T };
  }

  const call: ModelCall = {
    binding: binding.name,
    model: binding.model,
    prompt_sha256: promptHash,
    duration_ms: Math.round(performance.now() - startedAt),
    cost_usd: totalCost(attempts),
    tokens: sumTokens(attempts.map((attempt) => attempt.tokens)),
    attempts,
  };
  const last = attempts[attempts.length - 1];
  const finished: FinishedCall = success
    ? { ok: true, answer: success.answer, call }
    : { ok: false, error: `binding "${binding.name}" failed after ${attempts.length} attempt(s): ${last.error}`, call };
  request.memo?.keep(promptHash, finished);
  return success ? { ok: true, ...success, call } : (finished as ModelCallResult<T>);
}
