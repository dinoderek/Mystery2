import type { NotebookLink } from '@my2/shared';

export type SpeakerKind = 'investigator' | 'narrator' | 'character' | 'system';

export interface Speaker {
  kind: SpeakerKind;
  key: string;
  label: string;
}

export interface NarrationPart {
  text: string;
  speaker: Speaker;
  image_id?: string | null;
}

export interface NarrationEvent {
  sequence: number;
  event_type: string;
  narration_parts: NarrationPart[];
  payload?: Record<string, unknown> | null;
  created_at?: string;
}

export type DiscoveryOrigin =
  | { kind: 'location'; location_id: string; location_name: string }
  | { kind: 'character'; character_id: string; character_name: string };

// Carries no reasoning-path ("thread") information by design — those labels
// name red herrings and the solution outright, so they must not reach the
// player mid-game. The notebook groups by `origin` instead.
export interface DiscoveredClue {
  id: string;
  text: string;
  source: 'search' | 'talk';
  origin: DiscoveryOrigin;
  discovered_at: string | null;
  off_script: boolean;
  /** Clue-graph cases only: what the clue is, and whether a later clue took it back. */
  kind?: 'evidence' | 'statement' | 'tell';
  taken_back?: boolean;
  links: NotebookLink[];
}

/** Clue-graph cases only: what to do next, new on the turn it appears. */
export interface NotebookLead {
  key: string;
  text: string;
  new: boolean;
}

export interface GameState {
  /** The notebook's Story: the opening as it was narrated; null when the game has none. */
  story: string | null;
  locations: { id: string; name: string; summary?: string | null }[];
  characters: {
    id: string;
    first_name: string;
    location_name: string;
    sex: 'male' | 'female' | null;
    summary?: string | null;
  }[];
  discovered_clues: DiscoveredClue[];
  leads: NotebookLead[];
  /** Clue-graph cases only: the room itself (`spot` null), then each visible spot. */
  search_spots: { spot: string | null; searched: boolean }[];
  action_count: number;
  accusations_left: number;
  location: string;
  mode: 'explore' | 'talk' | 'accuse' | 'ended';
  current_talk_character: string | null;
  history: NarrationEvent[];
}

export interface Blueprint {
  id: string;
  title: string;
  /** Narrated at the profile's age when the list was asked for lines; null otherwise. */
  one_liner: string | null;
  blueprint_image_id?: string | null;
}

export type SessionMode = 'explore' | 'talk' | 'accuse' | 'ended';
export type SessionOutcome = 'win' | 'lose' | null;

export interface SessionSummary {
  game_id: string;
  blueprint_id: string;
  mystery_title: string;
  mystery_available: boolean;
  mode: SessionMode;
  action_count: number;
  outcome: SessionOutcome;
  last_played_at: string;
  created_at: string;
}

export interface SessionCatalog {
  in_progress: SessionSummary[];
  completed: SessionSummary[];
  counts: {
    in_progress: number;
    completed: number;
  };
}
