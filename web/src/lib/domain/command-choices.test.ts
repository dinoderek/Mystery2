import { expect, it } from 'vitest';
import { createGameState, createNarrationEvent } from '../../../../tests/testkit/src/fixtures';
import { moveChoices } from './command-choices';
import { toGameState } from './game-state';

it('counts only arrivals after the latest visit in a resumed game', () => {
  const state = toGameState(createGameState({ location: 'loc-barn' }), [
    createNarrationEvent({ sequence: 1, event_type: 'move', payload: { location_id: 'loc-garden' } }),
    createNarrationEvent({ sequence: 2, event_type: 'move', payload: { location_id: 'loc-kitchen' } }),
    createNarrationEvent({ sequence: 3, event_type: 'move', payload: { destination: 'loc-garden' } }),
    createNarrationEvent({ sequence: 4, event_type: 'end_talk', payload: { location_id: 'loc-garden' } }),
    createNarrationEvent({ sequence: 5, event_type: 'move', payload: { location_id: 'loc-barn' } }),
    createNarrationEvent({ sequence: 6, event_type: 'search', payload: { location_id: 'loc-barn' } }),
  ]);

  expect(moveChoices(state).map(({ id, visitsAgo }) => [id, visitsAgo])).toEqual([
    ['loc-kitchen', 2],
    ['loc-garden', 1],
    ['loc-barn', 0],
  ]);
});
