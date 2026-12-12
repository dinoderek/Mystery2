import { describe, expect, it } from "vitest";

import { ENDPOINTS } from "../../../packages/game-engine/src/endpoints/index.ts";

// Which endpoints run as a profile, held to the rule rather than to habit.
//
// The criterion is ownership: an endpoint that manages or plays a game session,
// or reads and changes a profile's own settings, runs as somebody, and
// everything else does not, unless what it answers is narrated at the
// profile's reading age, as the case list's lines are. Nothing can check that
// statically — a handler's access is a claim about what it touches — so the
// claim is written down here, and a new endpoint has to come past it.

const CATALOG_ENDPOINTS = ["blueprint-scenes"];
// Shared content, but narrated at the profile's reading age.
const NARRATED_FOR_THE_PROFILE = ["blueprints-list"];

describe("endpoint access", () => {
  it("lists exactly the endpoints the game answers", () => {
    expect(ENDPOINTS.map((endpoint) => endpoint.name).sort()).toEqual([
      "blueprint-scenes",
      "blueprints-list",
      "game-enter",
      "game-get",
      "game-sessions-list",
      "game-start",
      "game-turn",
      "profile-display",
      "profile-settings",
    ]);
  });

  it("runs as a profile for everything that manages or plays a session, a profile's settings, or narrates for the profile", () => {
    const profileScoped = ENDPOINTS.filter((endpoint) => endpoint.access === "profile")
      .map((endpoint) => endpoint.name)
      .sort();

    // Every session endpoint is a `game-*`, and every `game-*` is one; a
    // profile's own settings are `profile-*`.
    expect(profileScoped).toEqual(
      ENDPOINTS.map((endpoint) => endpoint.name)
        .filter((name) => name.startsWith("game-") || name.startsWith("profile-") || NARRATED_FOR_THE_PROFILE.includes(name))
        .sort(),
    );
  });

  it("runs without one only for endpoints over shared content", () => {
    const catalog = ENDPOINTS.filter((endpoint) => endpoint.access === "catalog")
      .map((endpoint) => endpoint.name)
      .sort();

    expect(catalog).toEqual([...CATALOG_ENDPOINTS].sort());
  });

  it("plays a turn as the profile that owns the game", () => {
    expect(ENDPOINTS.find((endpoint) => endpoint.name === "game-turn")).toMatchObject({
      access: "profile",
      methods: ["POST"],
    });
  });

  it("makes every endpoint declare which it is", () => {
    for (const endpoint of ENDPOINTS) {
      expect([endpoint.name, endpoint.access]).toEqual([
        endpoint.name,
        expect.stringMatching(/^(profile|catalog)$/),
      ]);
    }
  });
});
