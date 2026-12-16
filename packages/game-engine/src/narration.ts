import {
  INVESTIGATOR_SPEAKER,
  NARRATOR_SPEAKER,
  readSpeaker,
  type Speaker,
} from "./speaker.ts";
import type { LogWriter } from "./logging.ts";
import type { SaveEvent } from "./context.ts";
import { ACCUSE_FAILED, ACCUSE_RESOLVED, CASE_QUESTION } from "./accusations.ts";

export interface NarrationPart {
  text: string;
  speaker: Speaker;
  image_id?: string | null;
}

export interface NarrationEventRecord {
  sequence: number;
  event_type: string;
  narration_parts: NarrationPart[];
  payload?: Record<string, unknown> | null;
  created_at?: string;
}

export interface NarrationDiagnostics {
  action: string;
  event_category: string;
  mode: string;
  resulting_mode: string;
  /** The game's count of actions once this event is played. */
  action_count: number | null;
  /** Whether the event's action added one to the count. */
  counted: boolean;
  trigger: string | null;
  related_sequence?: number | null;
}

export interface InsertNarrationEventInput {
  session_id: string;
  event_type: string;
  actor: string;
  narration_parts: NarrationPart[];
  payload?: Record<string, unknown> | null;
  /**
   * Model that produced this event's narration (from the provider's
   * `resolvedModel`). Null/omitted for events with no associated AI call.
   */
  model?: string | null;
  /**
   * The age the model wrote this event's narration at, recorded in its
   * payload when there is a `model`, and required then: every narrated event
   * records its age, and an engine-written one records none.
   */
  reading_age?: number;
  diagnostics?: NarrationDiagnostics;
  logger?: LogWriter;
}

interface EventRow {
  sequence: unknown;
  event_type: unknown;
  narration: unknown;
  narration_parts: unknown;
  payload: unknown;
  created_at?: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value : null;
}

function readImageIdFromPayload(payload: unknown): string | null {
  if (!isRecord(payload)) {
    return null;
  }

  return readString(payload.image_id) ??
    readString(payload.location_image_id) ??
    readString(payload.character_portrait_image_id) ??
    readString(payload.blueprint_image_id);
}

function fallbackSpeakerForEvent(row: EventRow): Speaker {
  if (row.event_type === "ask" && isRecord(row.payload)) {
    const characterName = readString(row.payload.character_name) ??
      readString(row.payload.character);
    if (characterName) {
      return {
        kind: "character",
        key: `character:${characterName.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
        label: characterName,
      };
    }
  }

  return NARRATOR_SPEAKER;
}

export function createNarrationPart(
  text: string,
  speaker: Speaker,
  imageId?: string | null,
): NarrationPart {
  return {
    text,
    speaker,
    ...(imageId ? { image_id: imageId } : {}),
  };
}

export function createNarrationDiagnostics(
  diagnostics: NarrationDiagnostics,
): NarrationDiagnostics {
  return {
    ...diagnostics,
    trigger: diagnostics.trigger ?? null,
    related_sequence: diagnostics.related_sequence ?? null,
  };
}

export function narrationTextFromParts(narrationParts: NarrationPart[]): string {
  return narrationParts.map((part) => part.text.trim()).filter(Boolean).join("\n\n");
}

export function parseNarrationParts(
  value: unknown,
  fallback: {
    narration?: string | null;
    speaker?: Speaker;
    image_id?: string | null;
  } = {},
): NarrationPart[] {
  if (Array.isArray(value)) {
    const parts = value
      .filter((entry): entry is Record<string, unknown> => isRecord(entry))
      .map((entry) => {
        const text = readString(entry.text);
        if (!text) {
          return null;
        }

        return createNarrationPart(
          text,
          readSpeaker(entry.speaker, fallback.speaker ?? NARRATOR_SPEAKER),
          readString(entry.image_id) ?? null,
        );
      })
      .filter((entry): entry is NarrationPart => entry !== null);

    if (parts.length > 0) {
      return parts;
    }
  }

  const fallbackText = readString(fallback.narration);
  if (!fallbackText) {
    return [];
  }

  return [
    createNarrationPart(
      fallbackText,
      fallback.speaker ?? NARRATOR_SPEAKER,
      fallback.image_id ?? null,
    ),
  ];
}

/** The line rebuilt from what an event did, for events saved without the typed one. */
function extractPlayerInput(row: EventRow): string | null {
  if (!isRecord(row.payload)) {
    return null;
  }

  const eventType = readString(row.event_type);
  if (eventType === "ask" || eventType === CASE_QUESTION) {
    return readString(row.payload.player_input);
  }
  if (eventType === ACCUSE_FAILED || eventType === ACCUSE_RESOLVED) {
    return readString(row.payload.player_reasoning);
  }
  if (eventType === "move") {
    // The arrival into the starting location is a move the player never typed:
    // they confirmed the opening, they did not issue a command. Synthesizing
    // "move to X" for it would put a phantom line in the transcript on resume
    // that was not there while playing.
    if (readString(row.payload.role) === "enter") {
      return null;
    }
    const locationName = readString(row.payload.location_name);
    return locationName ? `move to ${locationName}` : null;
  }
  if (eventType === "talk") {
    const characterName = readString(row.payload.character_name);
    return characterName ? `talk to ${characterName}` : null;
  }
  if (eventType === "search") {
    const searchQuery = readString(row.payload.search_query);
    return searchQuery ? `search ${searchQuery}` : "look around";
  }

  return null;
}

/** The line the player typed for this event, as stored with it. */
function readTypedInput(row: EventRow): string | null {
  return isRecord(row.payload) ? readString(row.payload.input) : null;
}

/**
 * A saved payload as the browser gets it: without `lies`, which games saved in
 * the play database may still carry, with reasons that name what a character
 * hides.
 */
export function clientPayload(payload: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(payload).filter(([key]) => key !== "lies"));
}

/**
 * One event as a transcript shows it, for the browser. The player's line
 * comes first: the one stored with the event, or for an event saved without
 * one, the line rebuilt from what it did.
 */
export function readNarrationEvent(row: EventRow): NarrationEventRecord {
  const speaker = isRecord(row.payload)
    ? readSpeaker(row.payload.speaker, fallbackSpeakerForEvent(row))
    : fallbackSpeakerForEvent(row);
  const narration = readString(row.narration);

  const responseParts = parseNarrationParts(row.narration_parts, {
    narration,
    speaker,
    image_id: readImageIdFromPayload(row.payload),
  });

  const playerInput = readTypedInput(row) ?? extractPlayerInput(row);
  const narrationParts = playerInput
    ? [createNarrationPart(playerInput, INVESTIGATOR_SPEAKER), ...responseParts]
    : responseParts;

  return {
    sequence: typeof row.sequence === "number" ? row.sequence : 0,
    event_type: readString(row.event_type) ?? "event",
    narration_parts: narrationParts,
    payload: isRecord(row.payload) ? clientPayload(row.payload) : null,
    created_at: typeof row.created_at === "string" ? row.created_at : undefined,
  };
}

/** Builds the event a narration is saved as at `sequence`, without writing it. */
export function buildNarrationEvent(
  input: InsertNarrationEventInput,
  sequence: number,
): SaveEvent {
  const payload = input.payload ? { ...input.payload } : {};

  if (input.model) {
    if (input.reading_age === undefined) {
      throw new Error(`A narrated ${input.event_type} event needs the reading age it was written at`);
    }
    payload.reading_age = input.reading_age;
  }

  if (input.diagnostics) {
    payload.diagnostics = {
      session_id: input.session_id,
      sequence,
      event_type: input.event_type,
      part_count: input.narration_parts.length,
      ...createNarrationDiagnostics(input.diagnostics),
    };
  }

  return {
    event_type: input.event_type,
    actor: input.actor,
    payload: Object.keys(payload).length > 0 ? payload : null,
    narration: narrationTextFromParts(input.narration_parts),
    narration_parts: input.narration_parts,
    model: input.model ?? null,
  };
}

export function logNarrationEventSaved(
  input: InsertNarrationEventInput,
  sequence: number,
): void {
  input.logger?.log("narration_event.persisted", {
    session_id: input.session_id,
    event_type: input.event_type,
    sequence,
    part_count: input.narration_parts.length,
    ...(input.diagnostics ? createNarrationDiagnostics(input.diagnostics) : {}),
  });
}
