import http from "node:http";
import type { AddressInfo } from "node:net";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { parseGraphSearchOutput } from "../../../packages/game-engine/src/ai-contracts.ts";
import { summarizeUsage } from "../../../packages/game-engine/src/ai-provider-anthropic.ts";
import { createAIProviderFromProfile } from "../../../packages/game-engine/src/ai-provider.ts";
import { buildNarrationMessages, buildRoleMessages } from "../../../packages/game-engine/src/role-request.ts";

/** One request the stub received, as the API would read it. */
interface Received {
  path: string;
  headers: http.IncomingHttpHeaders;
  body: Record<string, unknown>;
}

/** A reply the stub sends: a status and a JSON body. */
type Reply = { status: number; body: unknown };

let server: http.Server;
let url: string;
let received: Received[];
let replies: Reply[];

beforeEach(async () => {
  received = [];
  replies = [];
  server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => {
      received.push({ path: req.url ?? "", headers: req.headers, body: JSON.parse(raw) });
      const reply = replies.shift() ?? { status: 500, body: { type: "error", error: { type: "api_error", message: "no reply queued" } } };
      res.writeHead(reply.status, { "content-type": "application/json" });
      res.end(JSON.stringify(reply.body));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(async () => {
  vi.restoreAllMocks();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

function message(text: string, extra: Record<string, unknown> = {}): Reply {
  return {
    status: 200,
    body: {
      id: "msg_test",
      type: "message",
      role: "assistant",
      model: "claude-sonnet-5-5",
      content: [{ type: "thinking", thinking: "", signature: "sig" }, { type: "text", text }],
      stop_reason: "end_turn",
      stop_sequence: null,
      usage: { input_tokens: 1000, output_tokens: 200, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
      ...extra,
    },
  };
}

function apiError(status: number, type: string): Reply {
  return { status, body: { type: "error", error: { type, message: `${type} from stub` } } };
}

function provider(effort?: "low" | "high", env: Record<string, string> = {}) {
  return createAIProviderFromProfile(
    { provider: "anthropic", model: "claude-sonnet-5-5", ...(effort ? { effort } : {}) },
    {
      apiKey: "sk-ant-test",
      env: { MYSTERY_ANTHROPIC_URL: url, AI_ANTHROPIC_BASE_BACKOFF_MS: "1", ...env },
    },
  );
}

const SEARCH = {
  role: "graph_search" as const,
  prompt: "Search prompt",
  context: { location_name: "Kitchen" },
  parse: parseGraphSearchOutput,
};

describe("anthropic provider", () => {
  it("sends the shared narration pair with the key, at low effort by default", async () => {
    replies.push(message("  The kitchen is warm.  "));

    expect(await provider().generateNarration("Narrate the kitchen")).toBe("The kitchen is warm.");

    const [request] = received;
    const { system, user } = buildNarrationMessages("Narrate the kitchen");
    expect(request.path).toBe("/v1/messages");
    expect(request.headers.authorization).toBe("Bearer sk-ant-test");
    expect(request.body).toMatchObject({
      model: "claude-sonnet-5-5",
      system,
      messages: [{ role: "user", content: user }],
      output_config: { effort: "low" },
    });
    expect((request.body.output_config as Record<string, unknown>).format).toBeUndefined();
  });

  it("constrains a role's output with its schema and parses the reply", async () => {
    replies.push(message(JSON.stringify({ narration: "You find a spoon." })));

    const output = await provider("high").generateRoleOutput(SEARCH);

    expect(output.narration).toBe("You find a spoon.");
    const body = received[0].body;
    const { system, user } = buildRoleMessages(SEARCH);
    expect(body.system).toBe(system);
    expect(body.messages).toEqual([{ role: "user", content: user }]);
    const config = body.output_config as { effort: string; format: { type: string; schema: Record<string, unknown> } };
    expect(config.effort).toBe("high");
    expect(config.format.type).toBe("json_schema");
    expect(config.format.schema).toMatchObject({ type: "object", additionalProperties: false });
  });

  it("reports the serving model, tokens and cost of the last call", async () => {
    replies.push(message("Hello."));
    const ai = provider();

    await ai.generateNarration("Hi");

    expect(ai.resolvedModel).toBe("claude-sonnet-5-5");
    expect(ai.lastUsage).toEqual({ input_tokens: 1000, output_tokens: 200, cost_usd: (1000 * 2 + 200 * 10) / 1_000_000, attempts: 1 });
  });

  it("retries rate limits and overloads, then succeeds", async () => {
    replies.push(apiError(429, "rate_limit_error"), apiError(529, "overloaded_error"), message("At last."));

    const ai = provider();
    expect(await ai.generateNarration("Hi")).toBe("At last.");
    expect(received).toHaveLength(3);
    expect(ai.lastUsage?.attempts).toBe(3);
  });

  it("gives up after the last attempt with a retriable error", async () => {
    replies.push(apiError(500, "api_error"), apiError(500, "api_error"));

    await expect(provider(undefined, { AI_ANTHROPIC_MAX_ATTEMPTS: "2" }).generateNarration("Hi")).rejects.toMatchObject({
      name: "RetriableAIError",
      details: { code: "ANTHROPIC_TEMPORARY_FAILURE", status: 500 },
    });
    expect(received).toHaveLength(2);
  });

  it("fails a request error at once", async () => {
    replies.push(apiError(400, "invalid_request_error"));

    await expect(provider().generateNarration("Hi")).rejects.toThrow(/Anthropic error \(400\)/);
    expect(received).toHaveLength(1);
  });

  it("fails a refusal and a reply cut off at the token limit, unretried", async () => {
    replies.push(message("", { stop_reason: "refusal", stop_details: { type: "refusal", category: "cyber", explanation: null } }));
    await expect(provider().generateNarration("Hi")).rejects.toThrow(/declined the request \(category: cyber\)/);

    replies.push(message("{\"narr", { stop_reason: "max_tokens" }));
    await expect(provider().generateRoleOutput(SEARCH)).rejects.toThrow(/token limit/);
    expect(received).toHaveLength(2);
  });

  it("retries a reply with no text", async () => {
    replies.push(message("   "), message("Now with words."));

    expect(await provider().generateNarration("Hi")).toBe("Now with words.");
    expect(received).toHaveLength(2);
  });

  it("maps a closed port to a retriable connection error", async () => {
    const ai = createAIProviderFromProfile(
      { provider: "anthropic", model: "claude-sonnet-5-5" },
      { apiKey: "sk-ant-test", env: { MYSTERY_ANTHROPIC_URL: "http://127.0.0.1:9", AI_ANTHROPIC_MAX_ATTEMPTS: "1" } },
    );

    await expect(ai.generateNarration("Hi")).rejects.toMatchObject({
      name: "RetriableAIError",
      details: { code: "ANTHROPIC_CONNECTION" },
    });
  });

  it("ignores the SDK's own environment variables", async () => {
    vi.stubEnv("ANTHROPIC_BASE_URL", "http://127.0.0.1:9");
    vi.stubEnv("ANTHROPIC_AUTH_TOKEN", "tok-from-env");
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-ant-from-env");
    replies.push(message("Still here."));

    expect(await provider().generateNarration("Hi")).toBe("Still here.");
    expect(received[0].headers.authorization).toBe("Bearer sk-ant-test");
    vi.unstubAllEnvs();
  });

  it("requires a key", () => {
    expect(() => createAIProviderFromProfile({ provider: "anthropic", model: "claude-sonnet-5-5" })).toThrow("api_key");
  });
});

describe("anthropic usage", () => {
  it("prices cache tokens and leaves an unpriced model without a cost", () => {
    const usage = { input_tokens: 100, output_tokens: 10, cache_creation_input_tokens: 1000, cache_read_input_tokens: 10_000 };
    expect(summarizeUsage({ model: "claude-haiku-5-5", usage } as never)).toEqual({
      input_tokens: 11_100,
      output_tokens: 10,
      cost_usd: ((100 + 1000 * 1.25) * 0.1 + 10_000 * 0.01 + 10 * 0.5) / 1_000_000,
    });
    expect(summarizeUsage({ model: "claude-unknown", usage } as never).cost_usd).toBeNull();
  });
});
