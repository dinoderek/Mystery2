import { beforeEach, describe, expect, it } from 'vitest';
import {
  API_URL,
  MOCK_BLUEPRINT_ID,
  playLine,
  setStoredActionCount,
  setupApiTestAuth,
  type ApiAuthContext,
} from '../integration/helpers';

async function startSession(auth: ApiAuthContext): Promise<string> {
  const startRes = await fetch(`${API_URL}/game-start`, {
    method: 'POST',
    headers: auth.headers,
    body: JSON.stringify({ blueprint_id: MOCK_BLUEPRINT_ID }),
  });
  expect(startRes.status).toBe(200);
  const startData = await startRes.json();
  return startData.game_id as string;
}

async function loadSessionTranscript(auth: ApiAuthContext, gameId: string) {
  const getRes = await fetch(`${API_URL}/game-get?game_id=${gameId}`, {
    method: 'GET',
    headers: auth.headers,
  });
  expect(getRes.status).toBe(200);
  return await getRes.json();
}

describe('session list resume/view API flows', () => {
  let auth: ApiAuthContext;

  beforeEach(async () => {
    auth = await setupApiTestAuth('sessions-flow');
  });


  it('replays an in-progress session without changing the persisted transcript', async () => {
    const gameId = await startSession(auth);

    await playLine(auth, gameId, 'talk to Alice');
    await playLine(auth, gameId, 'Where were you when the cookies disappeared?');

    const preResumeData = await loadSessionTranscript(auth, gameId);
    expect(
      preResumeData.narration_events.map((entry: { event_type: string }) => entry.event_type),
    ).toEqual(['start', 'talk', 'ask']);

    const listRes = await fetch(`${API_URL}/game-sessions-list`, {
      method: 'GET',
      headers: auth.headers,
    });
    expect(listRes.status).toBe(200);
    const listData = await listRes.json();
    const row = listData.in_progress.find((entry: { game_id: string }) => entry.game_id === gameId);
    expect(row).toMatchObject({ mystery_available: true, mode: 'talk' });

    const resumedGetRes = await fetch(`${API_URL}/game-get?game_id=${gameId}`, {
      method: 'GET',
      headers: auth.headers,
    });
    expect(resumedGetRes.status).toBe(200);
    const resumedGetData = await resumedGetRes.json();
    expect(resumedGetData.state.mode).toBe('talk');
    expect(resumedGetData.narration_events).toEqual(preResumeData.narration_events);
  });

  it('preserves player inputs in the transcript on resume', async () => {
    const gameId = await startSession(auth);

    await playLine(auth, gameId, 'talk to Alice');
    const playerQuestion = 'Where were you when the cookies disappeared?';
    await playLine(auth, gameId, playerQuestion);

    const resumed = await loadSessionTranscript(auth, gameId);
    const askEvent = resumed.narration_events.find(
      (e: { event_type: string }) => e.event_type === 'ask',
    );
    expect(askEvent).toBeDefined();

    // The ask event must include the player's typed input as an investigator
    // narration part so that the transcript shows the player's question on resume.
    const investigatorParts = askEvent.narration_parts.filter(
      (p: { speaker: { kind: string } }) => p.speaker.kind === 'investigator',
    );
    expect(investigatorParts.length).toBeGreaterThanOrEqual(1);
    expect(investigatorParts[0].text).toBe(playerQuestion);
  });

  it('preserves player reasoning in the transcript on resume (accuse)', async () => {
    const gameId = await startSession(auth);

    const playerReasoning = 'accuse Alice based on motive and opportunity.';
    await playLine(auth, gameId, playerReasoning);

    const resumed = await loadSessionTranscript(auth, gameId);
    // Find the accuse event that carries player reasoning (accuse_failed or accuse_resolved)
    const accuseEvent = resumed.narration_events.find(
      (e: { event_type: string }) =>
        e.event_type === 'accuse_failed' || e.event_type === 'accuse_resolved',
    );
    expect(accuseEvent).toBeDefined();

    const investigatorParts = accuseEvent.narration_parts.filter(
      (p: { speaker: { kind: string } }) => p.speaker.kind === 'investigator',
    );
    expect(investigatorParts.length).toBeGreaterThanOrEqual(1);
    expect(investigatorParts[0].text).toBe(playerReasoning);
  });

  it('preserves targeted search query in the transcript on resume', async () => {
    const gameId = await startSession(auth);

    await playLine(auth, gameId, 'search check under the sink');

    const resumed = await loadSessionTranscript(auth, gameId);
    const searchEvent = resumed.narration_events.find(
      (e: { event_type: string }) => e.event_type === 'search',
    );
    expect(searchEvent).toBeDefined();

    const investigatorParts = searchEvent.narration_parts.filter(
      (p: { speaker: { kind: string } }) => p.speaker.kind === 'investigator',
    );
    expect(investigatorParts.length).toBeGreaterThanOrEqual(1);
    expect(investigatorParts[0].text).toBe('search check under the sink');
  });

  it('preserves a look around as typed in the transcript on resume', async () => {
    const gameId = await startSession(auth);

    await playLine(auth, gameId, 'look around');

    const resumed = await loadSessionTranscript(auth, gameId);
    const searchEvent = resumed.narration_events.find(
      (e: { event_type: string }) => e.event_type === 'search',
    );
    expect(searchEvent).toBeDefined();

    const investigatorParts = searchEvent.narration_parts.filter(
      (p: { speaker: { kind: string } }) => p.speaker.kind === 'investigator',
    );
    expect(investigatorParts.length).toBeGreaterThanOrEqual(1);
    expect(investigatorParts[0].text).toBe('look around');
  });

  it('opens a completed session in ended mode with persisted history', async () => {
    const gameId = await startSession(auth);
    // One route to the culprit: the empty jar, found once the crumbs lead to the
    // pantry shelf, and the score sheet that clears Bob.
    for (const line of ['look around', 'search the pantry shelf', 'go to the Living Room', 'look around']) await playLine(auth, gameId, line);

    // The judge probes the whole argument once, then rules it proven.
    await playLine(auth, gameId, 'accuse Alice: the cookie jar is empty, and the score sheet shows Bob was playing the board game.');
    const verdict = await playLine(auth, gameId, 'Nobody else could have.');
    expect(verdict.state.mode).toBe('ended');

    const preResumeData = await loadSessionTranscript(auth, gameId);
    expect(preResumeData.state.mode).toBe('ended');

    const listRes = await fetch(`${API_URL}/game-sessions-list`, {
      method: 'GET',
      headers: auth.headers,
    });
    expect(listRes.status).toBe(200);
    const listData = await listRes.json();
    const completedRow = listData.completed.find((entry: { game_id: string }) => entry.game_id === gameId);

    expect(completedRow).toBeDefined();
    expect(completedRow.mystery_available).toBe(true);
    expect(completedRow.mode).toBe('ended');

    const getData = await loadSessionTranscript(auth, gameId);

    expect(getData.state.mode).toBe('ended');
    expect(getData.narration_events.length).toBeGreaterThan(1);
    const lastEventParts = getData.narration_events.at(-1)?.narration_parts ?? [];
    expect(lastEventParts.some((p: { speaker: { kind: string } }) => p.speaker.kind === 'narrator')).toBe(true);
    expect(
      getData.narration_events.map((entry: { event_type: string }) => entry.event_type),
    ).toEqual(['start', 'search', 'search', 'move', 'search', 'accuse_failed', 'accuse_resolved']);
    expect(getData.narration_events).toEqual(preResumeData.narration_events);
  });
});

describe('three accusations, each a conversation with the judge', () => {
  let auth: ApiAuthContext;

  beforeEach(async () => {
    auth = await setupApiTestAuth('accusations-flow');
  });

  /** Six lines naming Bob and citing nothing: the judge asks why until it must rule, and rules it not proven. */
  async function heardOut(gameId: string, first: string): Promise<number[]> {
    const left: number[] = [];
    for (const line of [first, 'Bob did it', 'Bob, really', 'I am sure', 'It was him', 'I just know']) {
      left.push((await playLine(auth, gameId, line)).state.accusations_left);
    }
    return left;
  }

  it('asks what shows it, goes back for free, explores again, and wins', async () => {
    const gameId = await startSession(auth);

    const asked = await playLine(auth, gameId, 'accuse Bob because he was in the living room');
    expect(asked.events[0]).toMatchObject({ event_type: 'accuse_failed', payload: { clue_graph_accusation: { move: 'clarify' } } });
    expect(asked.state).toMatchObject({ mode: 'accuse', accusations_left: 3 });
    expect((await playLine(auth, gameId, 'back')).state).toMatchObject({ mode: 'explore', accusations_left: 3 });

    const searched = await playLine(auth, gameId, 'look around');
    expect(searched.state).toMatchObject({ mode: 'explore', action_count: 1, accusations_left: 3 });

    for (const line of ['search the pantry shelf', 'go to the Living Room', 'look around']) await playLine(auth, gameId, line);
    await playLine(auth, gameId, 'accuse');
    await playLine(auth, gameId, 'Alice took them: the cookie jar is empty, and the score sheet shows Bob was playing the board game.');
    const won = await playLine(auth, gameId, 'Nobody else could have.');
    expect(won.result).toBe('win');
    expect(won.state).toMatchObject({ mode: 'ended', accusations_left: 3 });
  });

  it('is heard out three times and ends lost, with the closing scene', async () => {
    const gameId = await startSession(auth);

    const left = [
      ...(await heardOut(gameId, 'accuse Bob')),
      ...(await heardOut(gameId, 'accuse Bob, again')),
      ...(await heardOut(gameId, 'accuse Bob, for sure')),
    ];
    expect(left).toEqual([3, 3, 3, 3, 3, 2, 2, 2, 2, 2, 2, 1, 1, 1, 1, 1, 1, 0]);

    const resumed = await loadSessionTranscript(auth, gameId);
    expect(resumed.state).toMatchObject({ mode: 'ended', accusations_left: 0 });
    const types = resumed.narration_events.map((event: { event_type: string }) => event.event_type);
    expect(types).toEqual(['start', ...Array(17).fill('accuse_failed'), 'accuse_resolved']);
    expect(resumed.narration_events.at(-1).payload).toMatchObject({ judge_result: 'lose' });
  });

  it('plays past the case\'s budget with the way back open, then has its accusations heard out', async () => {
    const gameId = await startSession(auth);
    setStoredActionCount(gameId, 40);

    expect((await playLine(auth, gameId, 'look around')).state).toMatchObject({ mode: 'explore', action_count: 41, accusations_left: 3 });
    expect((await playLine(auth, gameId, 'accuse')).state).toMatchObject({ mode: 'accuse' });
    expect((await playLine(auth, gameId, 'back')).state).toMatchObject({ mode: 'explore', action_count: 41, accusations_left: 3 });

    expect(await heardOut(gameId, 'accuse It was Bob')).toEqual([3, 3, 3, 3, 3, 2]);
    expect((await loadSessionTranscript(auth, gameId)).state).toMatchObject({ mode: 'explore' });
    expect(await heardOut(gameId, 'accuse It was Bob, I said')).toEqual([2, 2, 2, 2, 2, 1]);
    expect(await heardOut(gameId, 'accuse Bob!')).toEqual([1, 1, 1, 1, 1, 0]);
    expect((await loadSessionTranscript(auth, gameId)).state).toMatchObject({ mode: 'ended', action_count: 41 });
  });
});
