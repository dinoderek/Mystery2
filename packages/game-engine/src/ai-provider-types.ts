// The shapes every narrator provider shares. They live apart from the factory
// in ai-provider.ts so a provider module can implement them without importing
// the factory that builds it.

import type { AIRoleName } from "./ai-contracts.ts";

export type AIProviderName = "mock" | "openrouter" | "claude-cli" | "anthropic";

export interface AIRequestMetadata {
  request_id: string;
  endpoint: string;
  action: string;
  game_id?: string;
}

export interface AIRuntimeProfile {
  provider: AIProviderName;
  model: string;
  /** How hard an `anthropic` AI thinks; other backends ignore it. */
  effort?: "low" | "medium" | "high" | "xhigh" | "max";
}

export interface AIRoleOutputRequest<T> {
  role: AIRoleName;
  prompt: string;
  context: Record<string, unknown>;
  parse: (payload: unknown) => T;
  metadata?: AIRequestMetadata;
}

/** What the most recent call cost, where the provider reports it. */
export interface AICallUsage {
  input_tokens: number;
  output_tokens: number;
  cost_usd: number | null;
  attempts: number;
}

export interface AIProvider {
  profile: AIRuntimeProfile;
  /**
   * Model id that produced the most recent response. For OpenRouter this is the
   * model the API reports serving the request, which can differ from the
   * requested `profile.model` under routing or fallback; for the mock provider
   * it is the configured `profile.model`. Reads the configured model until the
   * first successful call updates it.
   */
  readonly resolvedModel: string;
  generateNarration(
    prompt: string,
    metadata?: AIRequestMetadata,
  ): Promise<string>;
  generateRoleOutput<T>(request: AIRoleOutputRequest<T>): Promise<T>;
  /** Usage of the most recent call; the claude CLI, Anthropic and OpenRouter report it, the mock does not. */
  readonly lastUsage?: AICallUsage | null;
}
