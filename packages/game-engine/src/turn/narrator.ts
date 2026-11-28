// The turn's calls to the narrator. Each call says which action it served;
// a role's failure reaches the player as the retriable 503 it always has been.

import { checkNarration } from "../ai-contracts.ts";
import {
  createAIRequestMetadata,
  type AIRequestMetadata,
  type AIRoleOutputRequest,
} from "../ai-provider.ts";
import { RetriableAIError } from "../errors.ts";
import type { TurnRuntime } from "./types.ts";

/** The endpoint every turn's AI calls are recorded under; `action` says which. */
export const TURN_ENDPOINT = "game-turn";

function metadataFor(runtime: TurnRuntime, action: string): AIRequestMetadata {
  return createAIRequestMetadata(runtime.req, {
    request_id: runtime.request_id,
    endpoint: TURN_ENDPOINT,
    action,
    game_id: runtime.game_id,
  });
}

function logRetriable(runtime: TurnRuntime, action: string, error: RetriableAIError): void {
  runtime.logger.log("request.ai_retriable", {
    game_id: runtime.game_id,
    action,
    code: error.details.code ?? null,
    status: error.details.status ?? null,
    error: error.message,
  });
}

/**
 * Free narration, as an arrival uses. A failure is passed on as it came; a
 * narration that leaves a quotation open becomes a retriable invalid output.
 */
export async function narrate(runtime: TurnRuntime, action: string, prompt: string): Promise<string> {
  try {
    return checkNarration(await runtime.provider.generateNarration(prompt, metadataFor(runtime, action)));
  } catch (error) {
    if (error instanceof RetriableAIError) logRetriable(runtime, action, error);
    throw error;
  }
}

/**
 * One role's structured output. A retriable failure is passed on; any other
 * failure, an output that did not parse included, becomes a retriable
 * `AI_INVALID_OUTPUT`.
 */
export async function askRole<T>(
  runtime: TurnRuntime,
  action: string,
  request: Omit<AIRoleOutputRequest<T>, "metadata">,
): Promise<T> {
  try {
    return await runtime.provider.generateRoleOutput({ ...request, metadata: metadataFor(runtime, action) });
  } catch (error) {
    if (error instanceof RetriableAIError) {
      logRetriable(runtime, action, error);
      throw error;
    }
    // The cause is what the log needs: a reply that was not JSON, or which
    // rule of the role's contract it broke.
    return rejectOutput(runtime, action, "AI output validation failed", {
      role: request.role,
      cause: error instanceof Error ? error.message : String(error),
    });
  }
}

/** Refuses a narrator answer the turn cannot use, as a retriable failure, logged once with `details`. */
export function rejectOutput(
  runtime: TurnRuntime,
  action: string,
  reason: string,
  details: Record<string, unknown> = {},
): never {
  runtime.logger.log("request.ai_retriable", {
    game_id: runtime.game_id,
    action,
    code: "AI_INVALID_OUTPUT",
    error: reason,
    ...details,
  });
  throw new RetriableAIError("AI output validation failed", { code: "AI_INVALID_OUTPUT" });
}
