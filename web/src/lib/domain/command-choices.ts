import type { TurnChoice } from '@my2/shared';
import type { GameState, NarrationEvent } from '../types/game';

/** Count arrivals, including the starting scene, up to each place's latest visit. */
function visitsAgo(history: NarrationEvent[]): Map<string, number> {
  const visits = new Map<string, number>();
  let ago = 0;
  for (let index = history.length - 1; index >= 0; index -= 1) {
    const event = history[index];
    const place = event.payload?.location_id ?? event.payload?.destination;
    if (event.event_type !== 'move' || typeof place !== 'string') continue;
    if (!visits.has(place)) visits.set(place, ago);
    ago += 1;
  }
  return visits;
}

export function moveChoices(state: GameState) {
  const visits = visitsAgo(state.history);
  return state.locations.map(({ id, name }) => ({
    id,
    name,
    isCurrent: id === state.location,
    people: state.characters.filter((person) => person.location_name === id).map((person) => person.first_name),
    visitsAgo: visits.get(id),
  }));
}

export function talkChoices(state: GameState) {
  return state.characters.filter((person) => person.location_name === state.location);
}

/** The action menu's tabs, in the order shown. */
export const MENU_TABS = ['talk', 'search', 'move', 'accuse'] as const;
export type MenuTab = (typeof MENU_TABS)[number];

/** The tab a menu opens at: `act` opens at talk when someone is here, else at search. */
export function menuTab(state: GameState, view: MenuTab | 'act'): MenuTab {
  if (view !== 'act') return view;
  return talkChoices(state).length > 0 ? 'talk' : 'search';
}

/** The room itself first, then each spot the player can see here. */
export function searchChoices(state: GameState) {
  return state.search_spots;
}

/** The line a choice shows in the transcript, as the server records it; null for a stale choice. */
export function choiceLine(state: GameState, choice: TurnChoice): string | null {
  if (choice.type === 'search') return choice.spot === null ? 'look around' : `search ${choice.spot}`;
  const name = choice.type === 'move'
    ? state.locations.find(({ id }) => id === choice.destination)?.name
    : state.characters.find(({ id }) => id === choice.character_id)?.first_name;
  return name ? `${choice.type} to ${name}` : null;
}
