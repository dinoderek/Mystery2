// How a scripted line reaches the game and what comes back, for the golden
// transcripts.
//
// A driver is the one part of the harness that knows how a line of input
// becomes requests. `TurnDriver` sends each line to `game-turn` as typed and
// turns its answer into a `LineOutcome`; the screen and the golden files do not
// depend on how that happens.

import { GameTurnResponseSchema, type GameTurnResponse, type NarrationEvent } from "@my2/shared";
import { NARRATOR_SPEAKER, readSpeaker } from "../../../../web/src/lib/domain/speaker.ts";
import type { NarrationPart } from "../../../../web/src/lib/types/game.ts";

export type GameMode = "explore" | "talk" | "accuse" | "ended";

/** One event the player's screen gains: its type, its page label and its lines. */
export interface OutcomeEvent {
  event_type: string;
  payload?: Record<string, unknown>;
  narration_parts: NarrationPart[];
}

export interface ClueFound {
  id: string;
  text: string;
}

export type LineOutcome =
  /** An action the game played. */
  | {
      kind: "turn";
      events: OutcomeEvent[];
      mode: GameMode;
      action_count: number;
      clues: ClueFound[];
      result: "win" | "lose" | null;
    }
  /** A line the game did not act on: the player reads the hint. */
  | { kind: "refused"; hint: string }
  /** An overlay opens. `note` is the transcript line that goes with it, if any. */
  | { kind: "view"; overlay: "help" | "notebook" | "act" | "move" | "talk" | "search"; section: string | null; echo: boolean; note: string | null }
  /** The player left the case. */
  | { kind: "quit" }
  /** `age <n>` was answered: the line the game saved, or null when it saved nothing. */
  | { kind: "age"; reading_age: number; event: OutcomeEvent | null };

export interface GameDriver {
  /** Step into the starting location, as the player does after reading the premise. */
  enter(): Promise<LineOutcome>;
  /** Play one line as the player typed it. */
  submit(line: string): Promise<LineOutcome>;
}

/** What `game-start` tells the browser about the case. */
export interface StartState {
  locations: Array<{ id: string; name: string }>;
  characters: Array<{ id: string; first_name: string; location_id: string }>;
  location: string;
  mode: GameMode;
  action_count: number;
}

export interface DriverOptions {
  apiUrl: string;
  headers: HeadersInit;
  gameId: string;
  start: StartState;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readParts(payload: Record<string, unknown>): NarrationPart[] {
  if (!Array.isArray(payload.narration_parts)) return [];
  const parts: NarrationPart[] = [];
  for (const raw of payload.narration_parts) {
    if (!isRecord(raw) || typeof raw.text !== "string" || raw.text === "") continue;
    parts.push({
      text: raw.text,
      speaker: readSpeaker(raw.speaker, NARRATOR_SPEAKER),
      image_id: typeof raw.image_id === "string" ? raw.image_id : null,
    });
  }
  return parts;
}

/**
 * An accusation made with its reasoning in one line is saved as the judged
 * accusation alone, which would continue the page already open. On screen it
 * opens the accusation, as `accuse` alone does.
 */
function presentedType(eventType: string, playedIn: GameMode): string {
  const isJudged = eventType === "accuse_failed" || eventType === "accuse_resolved";
  return isJudged && playedIn === "explore" ? "accuse_start" : eventType;
}

function viewOutcome(answer: Extract<GameTurnResponse, { kind: "view" }>): LineOutcome {
  if (answer.view === "act" || answer.view === "move" || answer.view === "talk" || answer.view === "search") {
    return { kind: "view", overlay: answer.view, section: null, echo: false, note: null };
  }
  return answer.view === "help"
    ? { kind: "view", overlay: "help", section: null, echo: true, note: answer.note }
    : { kind: "view", overlay: "notebook", section: answer.section, echo: false, note: null };
}

export class TurnDriver implements GameDriver {
  private readonly options: DriverOptions;
  private mode: GameMode;
  private location: string;
  private talkingTo: string | null = null;

  constructor(options: DriverOptions) {
    this.options = options;
    this.mode = options.start.mode;
    this.location = options.start.location;
  }

  async enter(): Promise<LineOutcome> {
    const payload = await this.post("game-enter", { game_id: this.options.gameId });
    if (typeof payload.current_location === "string") this.location = payload.current_location;
    return {
      kind: "turn",
      events: [{ event_type: "move", payload: this.pagePayload("move"), narration_parts: readParts(payload) }],
      mode: this.mode,
      action_count: typeof payload.action_count === "number" ? payload.action_count : this.options.start.action_count,
      clues: [],
      result: null,
    };
  }

  async submit(line: string): Promise<LineOutcome> {
    const answer = GameTurnResponseSchema.parse(await this.post("game-turn", { game_id: this.options.gameId, input: line }));
    switch (answer.kind) {
      case "refused":
        return { kind: "refused", hint: answer.hint };
      case "view":
        return viewOutcome(answer);
      case "quit":
        this.mode = "ended";
        return { kind: "quit" };
      case "age":
        return {
          kind: "age",
          reading_age: answer.reading_age,
          event: answer.event
            ? { event_type: answer.event.event_type, payload: answer.event.payload ?? undefined, narration_parts: answer.event.narration_parts as NarrationPart[] }
            : null,
        };
      case "turn": {
        const playedIn = this.mode;
        this.mode = answer.state.mode;
        this.location = answer.state.location;
        this.talkingTo = answer.state.current_talk_character;
        return {
          kind: "turn",
          events: answer.events.map((event, index) => this.eventOutcome(event, index === 0 ? playedIn : null)),
          mode: answer.state.mode,
          action_count: answer.state.action_count,
          clues: answer.revealed_clues.map((clue) => ({ id: clue.id, text: clue.text })),
          result: answer.result,
        };
      }
    }
  }

  /** `playedIn` is the mode the line was typed in, for the turn's first event only. */
  private eventOutcome(event: NarrationEvent, playedIn: GameMode | null): OutcomeEvent {
    const eventType = playedIn ? presentedType(event.event_type, playedIn) : event.event_type;
    return {
      event_type: eventType,
      payload: this.pagePayload(eventType),
      narration_parts: readParts({ narration_parts: event.narration_parts }),
    };
  }

  /**
   * The naming half of an event's payload, as the browser fills it from where
   * the game stands after the turn: a page is labelled with its place or person.
   */
  private pagePayload(eventType: string): Record<string, unknown> | undefined {
    if (eventType === "talk" || eventType === "ask") {
      const character = this.options.start.characters.find((entry) => entry.id === this.talkingTo);
      return character ? { character_name: character.first_name } : undefined;
    }
    if (eventType === "move" || eventType === "end_talk") {
      const place = this.options.start.locations.find((entry) => entry.id === this.location);
      return { location_name: place?.name ?? this.location };
    }
    return undefined;
  }

  private async post(endpoint: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
    const response = await fetch(`${this.options.apiUrl}/${endpoint}`, {
      method: "POST",
      headers: this.options.headers,
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      throw new Error(`${endpoint} answered ${response.status}: ${await response.text()}`);
    }
    return (await response.json()) as Record<string, unknown>;
  }
}
