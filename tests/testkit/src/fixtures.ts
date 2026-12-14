/**
 * Shared test fixtures typed against the Zod schemas in @my2/shared.
 *
 * Every constant and factory calls `Schema.parse()` at creation time so that
 * schema drift is caught immediately rather than hiding behind stale mocks.
 *
 * Objects may carry extra fields beyond the schema (e.g. `location_name` on
 * characters) — parse validates required fields, but the full object is
 * returned so tests that rely on those extras continue to work.
 */

import {
  SpeakerSchema,
  SceneManifestSchema,
  ProceduralSceneSchema,
  type SceneManifest,
  type ProceduralScene,
  NarrationPartSchema,
  NarrationEventSchema,
  GameStateSchema,
  GameStartResponseSchema,
  SessionSummarySchema,
  SessionCatalogResponseSchema,
  BlueprintSummarySchema,
  TurnPlayedResponseSchema,
  TurnRefusedResponseSchema,
  TurnViewResponseSchema,
  TurnAgeResponseSchema,
  TurnQuitResponseSchema,
  BlueprintsListResponseSchema,
  GameEnterResponseSchema,
  GameGetResponseSchema,
  RevealedClueSchema,
  NotebookLeadSchema,
  DEFAULT_PROFILE_DISPLAY,
  ProfileDisplaySchema,
  ProfileSettingsSchema,
  type Speaker,
  type NarrationPart,
  type NarrationEvent,
  type GameState,
  type GameStartResponse,
  type SessionSummary,
  type SessionCatalogResponse,
  type BlueprintSummary,
  type TurnPlayedResponse,
  type TurnRefusedResponse,
  type TurnViewResponse,
  type TurnAgeResponse,
  type TurnQuitResponse,
  type BlueprintsListResponse,
  type GameEnterResponse,
  type GameGetResponse,
  type RevealedClue,
  type NotebookLead,
  type ProfileDisplay,
  type ProfileSettings,
} from "@my2/shared";

// ---------------------------------------------------------------------------
// Internal helper — validate then return the original (unstripped) object
// ---------------------------------------------------------------------------

function validate<T>(schema: { parse: (v: unknown) => unknown }, obj: T): T {
  schema.parse(obj);
  return obj;
}

export function createProceduralScene(overrides: Partial<ProceduralScene> = {}): ProceduralScene {
  return ProceduralSceneSchema.parse({
    kind: "procedural", location_id: "loc-kitchen", label: "The kitchen.",
    sky: "#aabbcc", ambient: "#ccddee", sun: { color: "#ffeedd", position: [-8, 15, 10] },
    camera: { position: [10, 8, 12], target: [0, 1, 0] },
    objects: [{ id: "floor", shape: "box", position: [0, -0.2, 0], rotation: [0, 0, 0], scale: [10, 0.2, 10], color: "#887766", material: "matte", motion: "still" }],
    ...overrides,
  });
}

export function createSceneManifest(overrides: Partial<SceneManifest> = {}): SceneManifest {
  return SceneManifestSchema.parse({ schema_version: "scene/1", blueprint_id: "123e4567-e89b-12d3-a456-426614174000", scenes: [], ...overrides });
}

// ---------------------------------------------------------------------------
// Validated speaker constants
// ---------------------------------------------------------------------------

export const NARRATOR_SPEAKER: Speaker = validate(SpeakerSchema, {
  kind: "narrator" as const,
  key: "narrator",
  label: "Narrator",
});

export const INVESTIGATOR_SPEAKER: Speaker = validate(SpeakerSchema, {
  kind: "investigator" as const,
  key: "you",
  label: "You",
});

export function characterSpeaker(name: string): Speaker {
  return validate(SpeakerSchema, {
    kind: "character" as const,
    key: `character:${name.toLowerCase()}`,
    label: name,
  });
}

// ---------------------------------------------------------------------------
// Location & character constants
// ---------------------------------------------------------------------------

/** Extra fields beyond the schema that the frontend reads. */
type CharacterWithLocationName = {
  id: string;
  first_name: string;
  location_id: string;
  location_name: string;
  sex: "male" | "female";
};

export const LOCATIONS = [
  { id: "loc-kitchen", name: "Kitchen" },
  { id: "loc-garden", name: "Garden" },
  { id: "loc-barn", name: "Barn" },
] as const;

export const CHARACTERS: readonly CharacterWithLocationName[] = [
  {
    id: "char-rosie",
    first_name: "Rosie",
    location_id: "loc-kitchen",
    location_name: "Kitchen",
    sex: "female" as const,
  },
  {
    id: "char-mayor",
    first_name: "Mayor Fox",
    location_id: "loc-kitchen",
    location_name: "Kitchen",
    sex: "male" as const,
  },
  {
    id: "char-bob",
    first_name: "Bob",
    location_id: "loc-garden",
    location_name: "Garden",
    sex: "male" as const,
  },
] as const;

// Validate each character satisfies the schema (location_name is extra, harmless)
CHARACTERS.forEach((c) => {
  const { id, first_name, location_id, sex } = c;
  GameStateSchema.shape.characters.element.parse({ id, first_name, location_id, sex });
});

// ---------------------------------------------------------------------------
// Game state
// ---------------------------------------------------------------------------

/** Where the kitchen can be searched: the room itself, and one spot. */
export const KITCHEN_SEARCH_SPOTS = [
  { spot: null, searched: false },
  { spot: "the cookie jar", searched: false },
];

export const BASE_GAME_STATE = createGameState();

export function createGameState(
  overrides?: Record<string, unknown>,
): GameState & { characters: CharacterWithLocationName[] } {
  const state = {
    story: "The cookies vanished from the kitchen at noon.",
    locations: LOCATIONS.map((l) => ({ id: l.id, name: l.name })),
    characters: CHARACTERS.map((c) => ({
      id: c.id,
      first_name: c.first_name,
      location_id: c.location_id,
      location_name: c.location_name,
      sex: c.sex,
    })),
    leads: [],
    search_spots: KITCHEN_SEARCH_SPOTS,
    action_count: 10,
    accusations_left: 3,
    location: "Kitchen",
    mode: "explore" as const,
    current_talk_character: null,
    ...overrides,
  };
  // Validate the schema-required fields are present
  GameStateSchema.parse(state);
  return state as GameState & { characters: CharacterWithLocationName[] };
}

// ---------------------------------------------------------------------------
// Narration helpers
// ---------------------------------------------------------------------------

export function narrationResponse(
  text: string,
  speaker: Speaker,
  imageId?: string,
): { narration_parts: NarrationPart[] } {
  const part: NarrationPart = {
    text,
    speaker,
    ...(imageId ? { image_id: imageId } : {}),
  };
  validate(NarrationPartSchema, part);
  return { narration_parts: [part] };
}

export function createNarrationEvent(
  overrides?: Partial<NarrationEvent>,
): NarrationEvent {
  const event: NarrationEvent = {
    sequence: 1,
    event_type: "start",
    narration_parts: [{ text: "You enter the kitchen.", speaker: NARRATOR_SPEAKER }],
    ...overrides,
  };
  return validate(NarrationEventSchema, event);
}

// ---------------------------------------------------------------------------
// Game start response
// ---------------------------------------------------------------------------

export function createGameStartResponse(
  overrides?: Record<string, unknown>,
): GameStartResponse {
  const response = {
    game_id: "00000000-0000-0000-0000-000000000001",
    state: BASE_GAME_STATE,
    narration_events: [
      createNarrationEvent({ sequence: 1, event_type: "start" }),
    ],
    reading_age: 8,
    ...overrides,
  };
  GameStartResponseSchema.parse(response);
  return response as GameStartResponse;
}

/** The answer to `game-get`: a game's state and transcript, with the case it belongs to. */
export function createGameGetResponse(
  overrides?: Record<string, unknown>,
): GameGetResponse {
  const response = {
    blueprint_id: "00000000-0000-0000-0000-000000000002",
    mystery_title: "The Stolen Cake",
    state: BASE_GAME_STATE,
    narration_events: [
      createNarrationEvent({ sequence: 1, event_type: "start" }),
    ],
    reading_age: 8,
    ...overrides,
  };
  GameGetResponseSchema.parse(response);
  return response as GameGetResponse;
}

/** The answer to `game-enter`: the arrival at the starting location. */
export function createGameEnterResponse(
  overrides?: Record<string, unknown>,
): GameEnterResponse {
  const response = {
    narration_parts: [{ text: "You enter the kitchen.", speaker: NARRATOR_SPEAKER }],
    action_count: 10,
    mode: "explore" as const,
    current_location: "loc-kitchen",
    visible_characters: [],
    current_talk_character: null,
    ...overrides,
  };
  GameEnterResponseSchema.parse(response);
  return response as GameEnterResponse;
}

// ---------------------------------------------------------------------------
// Session summary & catalog
// ---------------------------------------------------------------------------

export function createSessionSummary(
  overrides?: Partial<SessionSummary>,
): SessionSummary {
  const summary: SessionSummary = {
    game_id: "00000000-0000-0000-0000-000000000001",
    blueprint_id: "00000000-0000-0000-0000-000000000002",
    mystery_title: "The Stolen Cake",
    mystery_available: true,
    mode: "explore",
    action_count: 8,
    outcome: null,
    last_played_at: "2026-03-10T12:00:00.000Z",
    created_at: "2026-03-09T12:00:00.000Z",
    ...overrides,
  };
  return validate(SessionSummarySchema, summary);
}

export function createSessionCatalog(
  overrides?: Partial<SessionCatalogResponse>,
): SessionCatalogResponse {
  const catalog: SessionCatalogResponse = {
    in_progress: [],
    completed: [],
    counts: { in_progress: 0, completed: 0 },
    ...overrides,
  };
  return validate(SessionCatalogResponseSchema, catalog);
}

export const EMPTY_CATALOG: SessionCatalogResponse = createSessionCatalog();

// ---------------------------------------------------------------------------
// Blueprint summary
// ---------------------------------------------------------------------------

export function createBlueprintSummary(
  overrides?: Partial<BlueprintSummary>,
): BlueprintSummary {
  const blueprint: BlueprintSummary = {
    id: "00000000-0000-0000-0000-000000000002",
    title: "The Stolen Cake",
    one_liner: "Find the cake",
    ...overrides,
  };
  return validate(BlueprintSummarySchema, blueprint);
}

export const MOCK_BLUEPRINT: BlueprintSummary = createBlueprintSummary();

/** The answer to `profile-settings`: a profile reading at 8, unless overridden. */
export function createProfileSettings(overrides?: Partial<ProfileSettings>): ProfileSettings {
  return validate(ProfileSettingsSchema, { reading_age: 8, ...overrides });
}

export function createProfileDisplay(overrides?: Partial<ProfileDisplay>): ProfileDisplay {
  return validate(ProfileDisplaySchema, { ...DEFAULT_PROFILE_DISPLAY, ...overrides });
}

export function createBlueprintsListResponse(
  blueprints: BlueprintSummary[] = [MOCK_BLUEPRINT],
): BlueprintsListResponse {
  return validate(BlueprintsListResponseSchema, { blueprints });
}

// ---------------------------------------------------------------------------
// game-turn answers
// ---------------------------------------------------------------------------

export function createTurnPlayedResponse(
  overrides?: Partial<TurnPlayedResponse>,
): TurnPlayedResponse {
  const response: TurnPlayedResponse = {
    kind: "turn",
    events: [
      {
        sequence: 2,
        event_type: "search",
        payload: { input: "search" },
        narration_parts: [{ text: "You search the area.", speaker: NARRATOR_SPEAKER }],
      },
    ],
    state: { mode: "explore", action_count: 9, accusations_left: 3, location: "loc-kitchen", current_talk_character: null },
    revealed_clues: [],
    leads: [],
    search_spots: KITCHEN_SEARCH_SPOTS,
    taken_back: [],
    clue_links: {},
    clue_link_completed: false,
    result: null,
    ...overrides,
  };
  return validate(TurnPlayedResponseSchema, response);
}

export function createTurnRefusedResponse(
  overrides?: Partial<TurnRefusedResponse>,
): TurnRefusedResponse {
  return validate(TurnRefusedResponseSchema, {
    kind: "refused" as const,
    reason: "unrecognized" as const,
    hint: "Commands: move to/go to <location>, search, help.",
    ...overrides,
  });
}

export function createTurnViewResponse(
  overrides?: Partial<TurnViewResponse>,
): TurnViewResponse {
  return validate(TurnViewResponseSchema, {
    kind: "view" as const,
    view: "notebook" as const,
    section: null,
    note: null,
    ...overrides,
  });
}

/** `age <n>` answered: the age, and the `age_change` line saved with it unless the game had that age already. */
export function createTurnAgeResponse(overrides?: Partial<TurnAgeResponse>): TurnAgeResponse {
  return validate(TurnAgeResponseSchema, { kind: "age" as const, reading_age: 9, event: null, ...overrides });
}

export function createTurnQuitResponse(): TurnQuitResponse {
  return validate(TurnQuitResponseSchema, { kind: "quit" as const });
}

/** A clue as the notebook holds it: its text and where it was found. */
export function createRevealedClue(overrides?: Partial<RevealedClue>): RevealedClue {
  const clue: RevealedClue = {
    id: "clue-crumbs",
    text: "Crumbs on the floor.",
    source: "search",
    origin: { kind: "location", location_id: "loc-kitchen", location_name: "Kitchen" },
    discovered_at: "2026-06-01T10:00:00.000Z",
    off_script: false,
    links: [],
    ...overrides,
  };
  return validate(RevealedClueSchema, clue);
}

/** A clue-graph lead, as the notebook lists it. */
export function createNotebookLead(overrides?: Partial<NotebookLead>): NotebookLead {
  const lead: NotebookLead = {
    key: "talk:thorne",
    text: "Mr. Thorne may know more.",
    new: false,
    ...overrides,
  };
  return validate(NotebookLeadSchema, lead);
}

// ---------------------------------------------------------------------------
// Image link
// ---------------------------------------------------------------------------

