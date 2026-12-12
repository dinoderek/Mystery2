// The endpoint registry.
//
// Each endpoint is a `handle(req, ctx) => Response`, a list of methods it
// answers, and the access it runs under. One SvelteKit route
// (`web/src/routes/api/[endpoint]/+server.ts`) reads this table to check the
// method, build the right context and delegate — once, for all of them.
//
// Adding an endpoint means adding it here: an unlisted name is a 404.
//
// ## Access
//
// Two behaviours, and the table below is where an endpoint picks one:
//
// - `"profile"` — the endpoint manages or plays a game session, so it runs as
//   somebody. The route rejects it without a profile, and it is handed an
//   `EngineContext` whose session and event stores are scoped to that profile.
// - `"catalog"` — the endpoint only reads content every profile shares. It
//   needs nobody, so the route does not ask for one, and it is handed a
//   `CatalogContext` that has no owned state on it to scope.
//
// The distinction is about *ownership*, not secrecy: the game is one process
// on the player's own machine, and a profile is how one person's cases stay
// separate from another's, not a wall against them. So the question to ask of
// a new endpoint is only ever "does this touch somebody's sessions?" — if it
// does not, it is `"catalog"`. A profile's own settings belong to it the same
// way, so they are `"profile"` too, and so is the case list, whose lines are
// narrated at the profile's reading age.

import type { CatalogContext, EngineContext } from "../context.ts";

import * as blueprintsList from "./blueprints-list.ts";
import * as blueprintScenes from "./blueprint-scenes.ts";
import * as gameEnter from "./game-enter.ts";
import * as gameGet from "./game-get.ts";
import * as gameSessionsList from "./game-sessions-list.ts";
import * as gameStart from "./game-start.ts";
import * as gameTurn from "./game-turn.ts";
import * as profileSettings from "./profile-settings.ts";
import * as profileDisplay from "./profile-display.ts";

export type EndpointMethod = "GET" | "POST";

/** Which of the two behaviours above an endpoint runs under. */
export type EndpointAccess = "profile" | "catalog";

interface EndpointBase {
  /** Path segment the browser calls: `/api/<name>`. */
  name: string;
  methods: readonly EndpointMethod[];
}

/** Runs as a profile, over state that belongs to it. */
export interface ProfileEndpoint extends EndpointBase {
  access: "profile";
  handle: (req: Request, ctx: EngineContext) => Promise<Response>;
}

/** Runs without one, over content every profile shares. */
export interface CatalogEndpoint extends EndpointBase {
  access: "catalog";
  handle: (req: Request, ctx: CatalogContext) => Promise<Response>;
}

export type EndpointDefinition = ProfileEndpoint | CatalogEndpoint;

const POST_ONLY: readonly EndpointMethod[] = ["POST"];
const GET_ONLY: readonly EndpointMethod[] = ["GET"];
const GET_OR_POST: readonly EndpointMethod[] = ["GET", "POST"];

export const ENDPOINTS: readonly EndpointDefinition[] = [
  { name: "blueprint-scenes", access: "catalog", methods: GET_ONLY, handle: blueprintScenes.handle },
  { name: "blueprints-list", access: "profile", methods: GET_OR_POST, handle: blueprintsList.handle },
  { name: "game-enter", access: "profile", methods: POST_ONLY, handle: gameEnter.handle },
  { name: "game-get", access: "profile", methods: GET_ONLY, handle: gameGet.handle },
  { name: "game-sessions-list", access: "profile", methods: GET_OR_POST, handle: gameSessionsList.handle },
  { name: "game-start", access: "profile", methods: POST_ONLY, handle: gameStart.handle },
  { name: "game-turn", access: "profile", methods: POST_ONLY, handle: gameTurn.handle },
  { name: "profile-display", access: "profile", methods: GET_OR_POST, handle: profileDisplay.handle },
  { name: "profile-settings", access: "profile", methods: GET_OR_POST, handle: profileSettings.handle },
];

const BY_NAME = new Map(ENDPOINTS.map((endpoint) => [endpoint.name, endpoint]));

/** Returns null for a name no endpoint answers to. */
export function findEndpoint(name: string): EndpointDefinition | null {
  return BY_NAME.get(name) ?? null;
}
