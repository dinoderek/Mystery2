import { beforeEach, describe, expect, it } from "vitest";
import {
  API_URL,
  BASE_URL,
  MOCK_BLUEPRINT_ID,
  playerCookie,
  seedTestImage,
  setupApiTestAuth,
  type ApiAuthContext,
} from "./helpers";

// The two behaviours, from either side.
//
// A profile is not a wall — the game is one process on the player's own
// machine. It is how one person's cases stay separate from another's, so what
// a missing cookie can reach is exactly what belongs to nobody: the cases'
// scenes and artwork. Anything that manages or plays a session, or is narrated
// at a profile's reading age as the case list is, needs someone to be, and
// there is no way to be them without a cookie naming a profile that exists.

// Bob's portrait rather than the cover or Alice's: suites in a run share one
// image directory, and `blueprint-images.test.ts` deletes the cover to prove a
// missing file 404s, and puts a `.webp` beside the first portrait for a while.
// Nothing deletes this one or puts a `.webp` beside it.
const REFERENCED_IMAGE_ID = "mock-case.character-char-bob.png";

const NO_PROFILE_HEADERS = { "Content-Type": "application/json" };

// The server's own cookie name, so this stays a test of an id that names no
// profile rather than of a cookie the server never looks at.
const UNKNOWN_PROFILE_HEADERS = {
  "Content-Type": "application/json",
  Cookie: `${playerCookie()}=00000000-0000-4000-8000-000000000000`,
};

describe("requests without a profile", () => {
  let auth: ApiAuthContext;

  beforeEach(async () => {
    auth = await setupApiTestAuth("unauthenticated");
    seedTestImage(REFERENCED_IMAGE_ID);
  });

  it("rejects session work with a missing cookie, and with one naming a profile that does not exist", async () => {
    const start = (headers: Record<string, string>) =>
      fetch(`${API_URL}/game-start`, {
        method: "POST",
        headers,
        body: JSON.stringify({ blueprint_id: MOCK_BLUEPRINT_ID }),
      });

    expect((await start(NO_PROFILE_HEADERS)).status).toBe(401);
    // A stale cookie — the profile was removed, or the database was replaced —
    // is signed out, not an error.
    expect((await start(UNKNOWN_PROFILE_HEADERS)).status).toBe(401);
    expect((await start(auth.headers)).status).toBe(200);
  });

  it("rejects every session endpoint, whichever way it is reached", async () => {
    // One per profile-scoped endpoint, so adding one that forgets to run as
    // somebody fails here rather than quietly serving another player's game.
    const sessionEndpoints: ReadonlyArray<readonly [string, "GET" | "POST"]> = [
      ["blueprints-list", "GET"],
      ["blueprints-list", "POST"],
      ["game-enter", "POST"],
      ["game-get", "GET"],
      ["game-sessions-list", "GET"],
      ["game-start", "POST"],
      ["game-turn", "POST"],
      ["profile-display", "GET"],
      ["profile-display", "POST"],
      ["profile-settings", "GET"],
      ["profile-settings", "POST"],
    ];

    for (const [name, method] of sessionEndpoints) {
      for (const headers of [NO_PROFILE_HEADERS, UNKNOWN_PROFILE_HEADERS]) {
        const res = await fetch(`${API_URL}/${name}`, {
          method,
          headers,
          ...(method === "POST" ? { body: "{}" } : {}),
        });
        expect(`${name} ${method} -> ${res.status}`).toBe(`${name} ${method} -> 401`);
      }
    }
  });

  it("serves a case's scenes without a profile, the same as with one", async () => {
    const read = async (headers?: Record<string, string>) => {
      const res = await fetch(`${API_URL}/blueprint-scenes?blueprint_id=${MOCK_BLUEPRINT_ID}`, headers ? { headers } : {});
      expect(res.status).toBe(200);
      return res.json();
    };
    const anonymous = await read();
    expect(anonymous.blueprint_id).toBe(MOCK_BLUEPRINT_ID);
    expect(await read(auth.headers)).toEqual(anonymous);
  });

  it("lists the cases only for a profile, since each line is narrated at its age", async () => {
    expect((await fetch(`${API_URL}/blueprints-list`)).status).toBe(401);
    const listed = await fetch(`${API_URL}/blueprints-list`, { headers: auth.headers });
    expect(listed.status).toBe(200);
    expect((await listed.json()).blueprints.some((b: { id: string }) => b.id === MOCK_BLUEPRINT_ID)).toBe(true);
  });

  it("serves image bytes without a profile", async () => {
    // The rule left on this route is containment, not access — it serves what
    // the blueprint names and nothing else beside it on disk, and that is
    // `blueprint-images.test.ts`.
    const served = await fetch(`${BASE_URL}/api/images/${MOCK_BLUEPRINT_ID}/${REFERENCED_IMAGE_ID}`);

    expect(served.status).toBe(200);
    expect(served.headers.get("content-type")).toBe("image/png");
  });
});
