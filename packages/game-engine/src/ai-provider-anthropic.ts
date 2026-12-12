// The narrator, called through the Anthropic Messages API with an API key.
//
// It sends the same two messages every provider sends (`buildRoleMessages`,
// `buildNarrationMessages`): the system message as the request's `system`, the
// user message as its one message. Role outputs are constrained with structured
// outputs, from the JSON Schema the role's parser is built on, as the claude
// CLI constrains them. `output_config.effort` comes from the AI's entry.
//
// The SDK's own retries are off, so every attempt is one line in the log; this
// module retries what can succeed on a second try (rate limits, overloads,
// server errors, timeouts, lost connections) and fails anything else at once.

import Anthropic from "@anthropic-ai/sdk";
import { jsonSchemaOutputFormat } from "@anthropic-ai/sdk/helpers/json-schema";

import { roleOutputJsonSchema } from "./ai-contracts.ts";
import type { AIRoleName } from "./ai-contracts.ts";
import { buildNarrationMessages, buildRoleMessages } from "./role-request.ts";
import type {
  AICallUsage,
  AIProvider,
  AIRequestMetadata,
  AIRoleOutputRequest,
  AIRuntimeProfile,
} from "./ai-provider-types.ts";
import { RetriableAIError } from "./errors.ts";

export const ANTHROPIC_DEFAULT_URL = "https://api.anthropic.com";

export interface AnthropicRuntimeConfig {
  /** `MYSTERY_ANTHROPIC_URL`, else the API. Never `ANTHROPIC_BASE_URL`. */
  base_url: string;
  timeout_ms: number;
  max_attempts: number;
  base_backoff_ms: number;
}

/** Enough room for any role's reply, with thinking; small enough to send unstreamed. */
const MAX_TOKENS = 16_000;

/**
 * US dollars per million tokens (input, output, cache read) for the models the
 * game is likely to name, at the base tier (Haiku 5.5 costs more above 100K
 * input tokens, far beyond a narrator prompt); a model not listed reports no
 * cost. Only models that take an effort are listed. Cache writes cost 1.25x input; the game sets no
 * cache breakpoints, so cache tokens are rare.
 */
const PRICES: Record<string, readonly [number, number, number]> = {
  "claude-haiku-5-5": [0.1, 0.5, 0.01],
  "claude-sonnet-5-5": [2, 10, 0.1],
  "claude-sonnet-5": [2, 10, 0.2],
  "claude-opus-5-5": [4, 20, 0.2],
  "claude-opus-5": [5, 25, 0.5],
  "claude-fable-5-2": [8, 40, 0.2],
};

interface Call {
  role: AIRoleName | "narration";
  system: string;
  user: string;
  jsonSchema: Record<string, unknown> | null;
}

export class AnthropicProvider implements AIProvider {
  readonly profile: AIRuntimeProfile;
  readonly #client: Anthropic;
  readonly #config: AnthropicRuntimeConfig;
  #resolvedModel: string;
  #lastUsage: AICallUsage | null = null;

  constructor(profile: AIRuntimeProfile, apiKey: string, config: AnthropicRuntimeConfig) {
    if (!apiKey) throw new Error("Missing api_key for provider=anthropic profile");
    this.profile = profile;
    this.#config = config;
    this.#resolvedModel = profile.model;
    // Every credential and address is given, so nothing in the environment
    // (ANTHROPIC_AUTH_TOKEN, ANTHROPIC_BASE_URL, a stored login) is consulted.
    this.#client = new Anthropic({
      apiKey,
      authToken: null,
      baseURL: config.base_url,
      timeout: config.timeout_ms,
      maxRetries: 0,
    });
  }

  get resolvedModel(): string {
    return this.#resolvedModel;
  }

  get lastUsage(): AICallUsage | null {
    return this.#lastUsage;
  }

  async generateNarration(prompt: string, metadata?: AIRequestMetadata): Promise<string> {
    const text = await this.#call({ role: "narration", ...buildNarrationMessages(prompt), jsonSchema: null }, metadata);
    return text.trim();
  }

  async generateRoleOutput<T>(request: AIRoleOutputRequest<T>): Promise<T> {
    const text = await this.#call(
      { role: request.role, ...buildRoleMessages(request), jsonSchema: roleOutputJsonSchema(request.role) },
      request.metadata,
    );
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch (error) {
      throw new Error(
        `Anthropic returned non-JSON payload for ${request.role}: ${error instanceof Error ? error.message : String(error)}`,
        { cause: error },
      );
    }
    return request.parse(parsed);
  }

  async #call(call: Call, metadata?: AIRequestMetadata): Promise<string> {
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
      effort: this.#effort(),
    };

    for (let attempt = 1; attempt <= this.#config.max_attempts; attempt += 1) {
      const startedAt = Date.now();
      try {
        const message = await this.#send(call);
        const text = readReply(message);
        this.#resolvedModel = message.model || this.profile.model;
        this.#lastUsage = { ...summarizeUsage(message), attempts: attempt };
        this.#log({
          ...baseLogData,
          outcome: "success",
          attempt,
          latency_ms: Date.now() - startedAt,
          responded_model: this.#resolvedModel,
          cost_usd: this.#lastUsage.cost_usd,
        });
        return text;
      } catch (thrown) {
        const error = classify(thrown);
        const retriable = error instanceof RetriableAIError;
        const isRetrying = retriable && attempt < this.#config.max_attempts;
        this.#log({
          ...baseLogData,
          outcome: isRetrying ? "retry" : "failure",
          attempt,
          latency_ms: Date.now() - startedAt,
          retriable,
          retriable_code: retriable ? error.details.code ?? null : null,
          retriable_status: retriable ? error.details.status ?? null : null,
          error: error.message,
        });
        if (!isRetrying) throw error;
        await sleep(backoff(this.#config.base_backoff_ms, attempt));
      }
    }

    throw new Error("Anthropic retry loop exited unexpectedly");
  }

  #send(call: Call): Promise<Anthropic.Message> {
    const format = call.jsonSchema
      ? (({ type, schema }) => ({ type, schema }))(jsonSchemaOutputFormat(call.jsonSchema as { type: "object" }))
      : null;
    return this.#client.messages.create({
      model: this.profile.model,
      max_tokens: MAX_TOKENS,
      system: call.system,
      messages: [{ role: "user", content: call.user }],
      output_config: { effort: this.#effort(), ...(format ? { format } : {}) },
    });
  }

  #effort(): NonNullable<AIRuntimeProfile["effort"]> {
    return this.profile.effort ?? "low";
  }

  #log(payload: Record<string, unknown>): void {
    console.log(JSON.stringify({ ts: new Date().toISOString(), event: "ai.anthropic.call", ...payload }));
  }
}

/**
 * The reply's text. A refusal or a reply cut off at the token limit is an
 * error, not retried: the same request would end the same way.
 */
function readReply(message: Anthropic.Message): string {
  if (message.stop_reason === "refusal") {
    const category = message.stop_details?.category ?? "unstated";
    throw new Error(`Anthropic declined the request (category: ${category})`);
  }
  if (message.stop_reason === "max_tokens") {
    throw new Error(`Anthropic stopped at the ${MAX_TOKENS}-token limit before finishing`);
  }
  const text = message.content
    .filter((block): block is Anthropic.TextBlock => block.type === "text")
    .map((block) => block.text)
    .join("");
  if (!text.trim()) {
    throw new RetriableAIError("Anthropic returned no text", { code: "ANTHROPIC_EMPTY_RESULT" });
  }
  return text;
}

/** The SDK's error as this module reports it: retriable when another try can help. */
function classify(error: unknown): Error {
  if (error instanceof RetriableAIError) return error;
  if (error instanceof Anthropic.APIConnectionTimeoutError) {
    return new RetriableAIError("Anthropic request timed out", { code: "ANTHROPIC_TIMEOUT" });
  }
  if (error instanceof Anthropic.APIConnectionError) {
    return new RetriableAIError(`Anthropic connection failed: ${error.message}`, { code: "ANTHROPIC_CONNECTION" });
  }
  if (error instanceof Anthropic.APIError) {
    const status = error.status ?? 0;
    if (status === 408 || status === 429 || status >= 500) {
      return new RetriableAIError("Anthropic temporary failure", {
        code: "ANTHROPIC_TEMPORARY_FAILURE",
        status,
        provider_details: error.message,
      });
    }
    return new Error(`Anthropic error (${status}): ${error.message}`, { cause: error });
  }
  return error instanceof Error ? error : new Error(String(error));
}

/** Tokens the reply used, cache included, and their cost where the model is priced. */
export function summarizeUsage(message: Pick<Anthropic.Message, "model" | "usage">): Omit<AICallUsage, "attempts"> {
  const usage = message.usage;
  const plain = usage.input_tokens ?? 0;
  const written = usage.cache_creation_input_tokens ?? 0;
  const read = usage.cache_read_input_tokens ?? 0;
  const output = usage.output_tokens ?? 0;
  const price = PRICES[message.model];
  const cost = price
    ? ((plain + written * 1.25) * price[0] + read * price[2] + output * price[1]) / 1_000_000
    : null;
  return { input_tokens: plain + written + read, output_tokens: output, cost_usd: cost };
}

function backoff(baseMs: number, attempt: number): number {
  return Math.min(baseMs * Math.max(1, 2 ** (attempt - 1)), 15_000);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
