import { beforeEach, describe, expect, it } from "vitest";

import {
  API_URL,
  MOCK_BLUEPRINT_ID,
  readStoredEvents,
  setupApiTestAuth,
  startMockGame,
  type ApiAuthContext,
} from "./helpers";

// Every endpoint that takes fields checks them against the shared schema and
// answers `400` naming the one that is wrong. The one that takes none
// (`game-sessions-list`) has nothing to check.

const REMOVED_ENDPOINTS = ["game-move", "game-search", "game-talk", "game-ask", "game-end-talk", "game-accuse"];

describe("the endpoint registry", () => {
  let auth: ApiAuthContext;

  beforeEach(async () => {
    auth = await setupApiTestAuth("request-validation");
  });

  it("answers 404 for each removed turn endpoint, signed in or not", async () => {
    const gameId = await startMockGame(auth);
    for (const name of REMOVED_ENDPOINTS) {
      for (const headers of [auth.headers, { "Content-Type": "application/json" }]) {
        const res = await fetch(`${API_URL}/${name}`, {
          method: "POST",
          headers,
          body: JSON.stringify({ game_id: gameId, destination: "loc-living-room" }),
        });
        expect(`${name} -> ${res.status}`).toBe(`${name} -> 404`);
      }
    }
    expect(readStoredEvents(gameId)).toHaveLength(1);
  });
});

describe("request validation", () => {
  let auth: ApiAuthContext;
  let gameId: string;

  beforeEach(async () => {
    auth = await setupApiTestAuth("request-validation");
    gameId = await startMockGame(auth);
  });

  async function expectBadField(res: Response, field: string | null) {
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.details.field).toBe(field);
    if (field) expect(body.error).toContain(field);
  }

  const post = (name: string, body: unknown) =>
    fetch(`${API_URL}/${name}`, {
      method: "POST",
      headers: auth.headers,
      body: typeof body === "string" ? body : JSON.stringify(body),
    });

  it("names the field game-start finds missing or wrong", async () => {
    await expectBadField(await post("game-start", {}), "blueprint_id");
    await expectBadField(await post("game-start", { blueprint_id: 7 }), "blueprint_id");
    await expectBadField(await post("game-start", { blueprint_id: "not-a-uuid" }), "blueprint_id");
    await expectBadField(await post("game-start", { blueprint_id: MOCK_BLUEPRINT_ID, ai_profile: 3 }), "ai_profile");
    await expectBadField(await post("game-start", { blueprint_id: MOCK_BLUEPRINT_ID, ai_profile: "  " }), "ai_profile");
    await expectBadField(await post("game-start", "not json"), null);
  });

  it("names the field game-enter finds missing or wrong", async () => {
    await expectBadField(await post("game-enter", {}), "game_id");
    await expectBadField(await post("game-enter", { game_id: 12 }), "game_id");
    await expectBadField(await post("game-enter", { game_id: "not-a-uuid" }), "game_id");
    await expectBadField(await post("game-enter", "not json"), null);
  });

  it("names the field game-turn finds missing or wrong", async () => {
    await expectBadField(await post("game-turn", { input: "look around" }), "game_id");
    await expectBadField(await post("game-turn", { game_id: "not-a-uuid", input: "look around" }), "game_id");
    await expectBadField(await post("game-turn", { game_id: gameId }), "input");
    await expectBadField(await post("game-turn", { game_id: gameId, input: 7 }), "input");
    await expectBadField(await post("game-turn", "not json"), null);
    expect(readStoredEvents(gameId)).toHaveLength(1);
  });

  it("names the field blueprints-list finds wrong, in a body or a query", async () => {
    await expectBadField(await post("blueprints-list", { one_liners: "yes" }), "one_liners");
    await expectBadField(await fetch(`${API_URL}/blueprints-list?one_liners=1`, { headers: auth.headers }), "one_liners");
    await expectBadField(await post("blueprints-list", "not json"), null);
  });

  it("names the game_id game-get finds missing or wrong", async () => {
    const get = (query: string) => fetch(`${API_URL}/game-get${query}`, { headers: auth.headers });

    await expectBadField(await get(""), "game_id");
    await expectBadField(await get("?game_id="), "game_id");
    await expectBadField(await get("?game_id=not-a-uuid"), "game_id");
    expect((await get(`?game_id=${gameId}`)).status).toBe(200);
  });

  it("names the reading_age profile-settings refuses, and keeps the age it had", async () => {
    expect((await post("profile-settings", { reading_age: 9 })).status).toBe(200);

    await expectBadField(await post("profile-settings", {}), "reading_age");
    await expectBadField(await post("profile-settings", { reading_age: 12 }), "reading_age");
    await expectBadField(await post("profile-settings", { reading_age: 5 }), "reading_age");
    await expectBadField(await post("profile-settings", { reading_age: 8.5 }), "reading_age");
    await expectBadField(await post("profile-settings", { reading_age: "9" }), "reading_age");
    await expectBadField(await post("profile-settings", "not json"), null);

    const kept = await fetch(`${API_URL}/profile-settings`, { headers: auth.headers });
    expect(await kept.json()).toEqual({ reading_age: 9 });
  });

  it("starts a game when the profile name has spaces around it", async () => {
    const res = await post("game-start", { blueprint_id: MOCK_BLUEPRINT_ID, ai_profile: " mock " });
    expect(res.status).toBe(200);
  });

  it("rejects invalid display preferences before saving any field", async () => {
    await expectBadField(await post("profile-display", { text_width: 76 }), "text_width");
    await expectBadField(await post("profile-display", { font_size: 11 }), "font_size");
    await expectBadField(await post("profile-display", { font_family: "fantasy" }), "font_family");
    await expectBadField(await post("profile-display", { font_style: "oblique" }), "font_style");
    await expectBadField(await post("profile-display", { font_size: 22, text_color: "red" }), "text_color");
    const kept = await fetch(`${API_URL}/profile-display`, { headers: auth.headers });
    expect(await kept.json()).toMatchObject({ font_size: 14, text_color: null });
  });
});
