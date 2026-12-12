import type { TurnChoice } from '@my2/shared';
import type { GameState, NarrationEvent } from '../types/game';
import { buildPlacesView } from './notebook';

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
  return buildPlacesView(state).map((place) => ({ ...place, visitsAgo: visits.get(place.id) }));
}

export function choiceLine(state: GameState, choice: TurnChoice): string | null {
  const name = choice.type === 'move'
    ? state.locations.find(({ id }) => id === choice.destination)?.name
    : state.characters.find(({ id }) => id === choice.character_id)?.first_name;
  return name ? `${choice.type} to ${name}` : null;
}
