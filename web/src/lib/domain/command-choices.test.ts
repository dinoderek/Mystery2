import { expect, it } from 'vitest';
import { CHARACTERS, createGameState, createNarrationEvent } from '../../../../tests/testkit/src/fixtures';
import { choiceLine, menuTab, moveChoices, searchChoices, talkChoices } from './command-choices';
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

it('uses exact IDs when a place name matches another place’s ID', () => {
  const state = toGameState(createGameState({
    location: 'library',
    locations: [{ id: 'atrium', name: 'Library' }, { id: 'library', name: 'Reading Room' }],
    characters: [
      { ...CHARACTERS[0], location_id: 'atrium' },
      { ...CHARACTERS[2], location_id: 'library' },
    ],
  }), []);

  expect(moveChoices(state)).toMatchObject([
    { id: 'atrium', isCurrent: false, people: ['Rosie'] },
    { id: 'library', isCurrent: true, people: ['Bob'] },
  ]);
  expect(talkChoices(state).map(({ first_name }) => first_name)).toEqual(['Bob']);
});

it('opens `act` at Talk when someone is here, else at Search; a named tab opens as named', () => {
  const kitchen = toGameState(createGameState({ location: 'loc-kitchen' }), []);
  const barn = toGameState(createGameState({ location: 'loc-barn' }), []);
  expect(menuTab(kitchen, 'act')).toBe('talk');
  expect(menuTab(barn, 'act')).toBe('search');
  expect(menuTab(kitchen, 'move')).toBe('move');
});

it('lists the room before the spots, and writes a search choice as the line it stands for', () => {
  const state = toGameState(createGameState(), []);
  expect(searchChoices(state).map(({ spot }) => spot)).toEqual([null, 'the cookie jar']);
  expect(choiceLine(state, { type: 'search', spot: null })).toBe('look around');
  expect(choiceLine(state, { type: 'search', spot: 'the cookie jar' })).toBe('search the cookie jar');
});
