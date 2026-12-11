# AI Configuration

Which AI narrates and where its key lives; setup: `QUICKSTART.md`.

## The file

`ai.json` in the config root lists the AIs this machine can narrate with; its
format: `ai.example.json`, `packages/game-engine/src/ai-config.ts`. It is
gitignored; `tracked-files` fails the gate if one is tracked. It is read once, at
start: a malformed file stops the server, a missing one leaves only mock. An
optional top-level `"default"` must name `mock` or an entry. `./dev doctor` lists
each AI's gaps and fails when the default cannot narrate. The example defaults to
`haiku`.

## Keys

An `openrouter` or `anthropic` AI uses its own `"key"` in `ai.json`, else its
backend's variable from the environment, then from `.env.local` in the config
root: `OPENROUTER_API_KEY` or `MYSTERY_ANTHROPIC_KEY`. None is tracked, and a key
never reaches the browser.

The Anthropic variable is the game's own, never `ANTHROPIC_API_KEY`: that name
would also reach the `claude` CLI and make it bill the key instead of its login.

## Choosing

A request names an AI or `default`, which the browser always sends. Sessions
resolve it per request, so changes reach games in play. `default` is the
first that applies:

1. **The run override**, `AI_PROFILE`, which `./dev run --ai <name>` sets for one
   process; `/settings` then shows a banner naming it.
2. **The stored choice** from `/settings`, one name per database.
3. **The file's default**, fresh databases included.
4. **Mock**.

**Never fall back to mock.** A choice or default that cannot narrate (an
`openrouter` or `anthropic` AI with no key, or a choice gone from the file) is an error naming
it: `game-start` and turns answer `500` and write nothing, and a run override
naming one stops the server. Any other unknown name is `400 Invalid ai_profile`.

## The settings page

`/settings` works before a profile exists, so a broken choice cannot lock a
machine out. An AI without its key is listed with the reason and cannot be chosen.

## The Anthropic backend

An `anthropic` AI calls the Anthropic Messages API with a Console API key
(`ai-provider-anthropic.ts`, on the official SDK). It sends the same system and
user pair as every provider, constrains role outputs with structured outputs
from the role's JSON Schema, and sets `output_config.effort` from the entry's
optional `"effort"` (`low` when absent; only `anthropic` entries take one).
Nothing in the environment besides `MYSTERY_ANTHROPIC_KEY` steers it:
`ANTHROPIC_BASE_URL`, `ANTHROPIC_AUTH_TOKEN` and stored logins are ignored, and
`MYSTERY_ANTHROPIC_URL` alone moves it (tests point it at a stub).

Rate limits, overloads, server errors, timeouts and lost connections are retried
(`AI_ANTHROPIC_MAX_ATTEMPTS`, `AI_ANTHROPIC_TIMEOUT_MS`,
`AI_ANTHROPIC_BASE_BACKOFF_MS`); any other error, a refusal or a reply cut off
at the token limit fails at once. Cost is worked out from the reply's tokens
for the models priced in the module, and is null for any other.

## The claude CLI backend

A `claude-cli` AI narrates through the local `claude` command and its login. Each
call runs in the temp directory with Claude Code's prompt, tools, MCP servers and
settings (this repo's `CLAUDE.md` included) kept out, so a login set only in
settings (`apiKeyHelper`, Bedrock, Vertex) fails. `ANTHROPIC_API_KEY` and
`ANTHROPIC_AUTH_TOKEN` are removed from its environment, so it never bills an
API key instead of that login.

## The call log

`AI_CALL_LOG=<file>` appends one JSON line per AI call: full prompt, context,
output, latency, and tokens and cost (claude CLI, Anthropic and OpenRouter). Its
`request_id` equals the one saved on the `game_events` rows that request played.
Serving `prod` sets it to the day's playtest folder unless already set
([`docs/local-infrastructure.md`](local-infrastructure.md)). The accusation
judge's context includes the solution, so keep the file gitignored.

## Tests and harnesses

Suites run mock by absence (`docs/testing.md`). A harness starting its own server
writes a temporary `ai.json` with only the AIs it asks for
(`scripts/lib/ai-seed.mjs`), so it never narrates with any other.

Changing resolution, the choice or a backend changes the mock and its tests
(`docs/ai-runtime.md`).
