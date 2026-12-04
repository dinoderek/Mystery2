import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { GameStartResponseSchema } from "@my2/shared";
import { createLocalTraceSource, extractSessionTrace } from "../../../evaluation/trace/lib/datasource.ts";
import { reconstructTrace } from "../../../evaluation/trace/lib/reconstruct.ts";
import { startOwnServer, type OwnServer } from "../../testkit/src/own-server";
import { MOCK_BLUEPRINT_ID, readStoredEvents } from "./helpers";

// Lore, played over the API under the mock narrator: what a turn made up and
// told is saved in its event's payload, handed to the later turns it applies to,
// and rebuilt the same from the stored game. This server logs every AI call
// (`AI_CALL_LOG`), so the contexts the narrator was sent can be read back.

let server: OwnServer;
let scratch: string;
let callLog: string;

beforeAll(async () => {
  scratch = fs.mkdtempSync(path.join(os.tmpdir(), "mystery-lore-"));
  callLog = path.join(scratch, "ai-calls.jsonl");
  server = await startOwnServer({ env: { AI_CALL_LOG: callLog } });
});

afterAll(async () => {
  await server?.stop();
  fs.rmSync(scratch, { recursive: true, force: true });
});

function loggedContexts(gameId: string): Array<Record<string, unknown> | null> {
  return fs
    .readFileSync(callLog, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line))
    .filter((call) => call.game_id === gameId)
    .map((call) => call.context);
}

describe("lore in a played game", () => {
  it("is saved with the turn that told it, handed to a later turn, and rebuilt the same from the stored game", async () => {
    const auth = await server.createPlayer("lore");
    const post = (endpoint: string, body: unknown) =>
      fetch(`${server.apiUrl}/${endpoint}`, { method: "POST", headers: auth.headers, body: JSON.stringify(body) });
    const started = GameStartResponseSchema.parse(await (await post("game-start", { blueprint_id: MOCK_BLUEPRINT_ID })).json());
    const gameId = started.game_id;
    for (const input of ["search", "talk to Alice", "What is that tune you hum?"]) {
      expect((await post("game-turn", { game_id: gameId, input })).status).toBe(200);
    }

    const moth = { about: { location: "loc-kitchen" }, fact: "A small brown moth flutters past you in Kitchen." };
    const tune = { about: { character: "char-alice" }, fact: "Alice hums the same little tune when thinking." };
    const events = readStoredEvents(gameId, server.database());
    expect(events.map((event) => [event.event_type, event.payload?.lore ?? null])).toEqual([
      ["start", null],
      ["search", [moth]],
      ["talk", [tune]],
      ["ask", null],
    ]);

    const asked = loggedContexts(gameId).at(-1)?.graph_talk_context as { lore?: unknown } | undefined;
    expect(asked?.lore).toEqual([
      { about: "Kitchen", fact: moth.fact },
      { about: "Alice", fact: tune.fact },
    ]);

    const source = createLocalTraceSource({ databasePath: server.databaseFile, repoRoot: process.cwd(), env: {} });
    const trace = await extractSessionTrace(source, gameId).finally(() => source.close?.());
    const rebuilt = reconstructTrace(trace).turns.at(-1)?.reconstructed_context?.graph_talk_context;
    expect(rebuilt?.lore).toEqual(asked?.lore);
  });
});
