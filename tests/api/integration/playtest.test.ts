// The playtest harness's loop, against the suite's mock server.
//
// A scripted investigator stands in for the model one, so this runs offline
// and deterministically. It proves the pieces a real playtest relies on: the
// engine decides what each line does and answers with one of four kinds,
// refused lines and views are not counted, free text in accuse mode becomes
// reasoning, the loop stops when the case ends, the run folder records it all,
// and a recorded game replays until the game no longer matches the recording.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { signIn } from '../../../evaluation/playtest/lib/api.ts';
import { scriptedInvestigator } from '../../../evaluation/playtest/lib/investigator.ts';
import { writeGameFolder } from '../../../evaluation/playtest/lib/output.ts';
import { playGame } from '../../../evaluation/playtest/lib/game.ts';
import { readMockCase } from '../../testkit/src/mock-case';
import { BASE_URL, MOCK_BLUEPRINT_ID } from './helpers';

const MOCK_BLUEPRINT = readMockCase();
const MOCK_TITLE = MOCK_BLUEPRINT.metadata.title;

const INPUTS = [
	'look around',
	'notebook',
	'help',
	'serch the pantry',
	'search the pantry shelf',
	'talk to Zed',
	'talk',
	'talk to alice',
	'Where were you last night?',
	'bye',
	'move',
	'search',
	'act',
	'go to living room',
	'accuse',
	// The judge probes the jar against Bob; going back then spends the accusation.
	'Bob did it: the cookie jar is empty.',
	'back',
	'look around',
	'accuse Alice took the cookies: the empty cookie jar, and the score sheet shows Bob was playing the board game.',
	// The judge probes; with the whole argument made, it rules.
	'Nobody else could have.',
	'this line is never reached'
];
// The game ends on the line before the last, which is never sent.
const PLAYED = INPUTS.slice(0, -1);

let scratch: string | null = null;

afterEach(() => {
	if (scratch) fs.rmSync(scratch, { recursive: true, force: true });
	scratch = null;
});

describe('playtest loop', () => {
	it('stops when the investigator quits, and the game is left as it was', async () => {
		const game = await playGame({
			api: await signIn(BASE_URL, 'playtest-quit', 8),
			blueprint: { id: MOCK_BLUEPRINT_ID, title: MOCK_TITLE },
			investigator: scriptedInvestigator(['quit', 'search'])
		});
		expect(game.stopReason).toBe('quit');
		expect(game.steps).toHaveLength(1);
		expect(game.steps[0].action).toEqual({ kind: 'quit' });
		expect(game.finalState.mode).toBe('explore');
		// The browser echoes `quit` like any other line.
		expect(game.transcript.at(-1)).toMatchObject({ kind: 'input', text: 'quit' });
	});

	it('plays a scripted game to the end through game-turn', async () => {
		const api = await signIn(BASE_URL, 'playtest-smoke', 8);

		const game = await playGame({
			api,
			blueprint: { id: MOCK_BLUEPRINT_ID, title: MOCK_TITLE },
			investigator: scriptedInvestigator(INPUTS)
		});

		expect(game.stopReason).toBe('ended');
		expect(game.result).toBe('win');
		expect(game.script).toEqual(PLAYED);

		const steps = game.steps;
		const byInput = Object.fromEntries(steps.map((step) => [step.input, step]));

		// A refused line prints the engine's hint and is not counted.
		expect(byInput['serch the pantry'].action).toMatchObject({ kind: 'refused', reason: 'unrecognized' });
		expect(byInput['serch the pantry'].actions_before).toBe(byInput['serch the pantry'].actions_after);
		expect(byInput['talk to Zed'].action).toEqual({
			kind: 'refused',
			reason: 'invalid-target',
			text: expect.stringContaining('"zed" is not a valid character. Try: Alice'),
		});

		// `help` is a view: the investigator is told it opened, as the browser says.
		expect(byInput['help'].action).toMatchObject({
			kind: 'view',
			view: 'help',
			text: 'Help menu opened.'
		});
		expect(byInput['help'].actions_before).toBe(byInput['help'].actions_after);
		for (const [command, typed] of [['talk', 'talk to <name>'], ['move', 'move to <place>'], ['search', 'search <spot>'], ['act', 'look around']]) {
			const step = byInput[command];
			expect(step.action).toMatchObject({ kind: 'view', view: command, text: expect.stringContaining(typed) });
			expect(step.actions_after).toBe(step.actions_before);
		}

		// Each played line is one turn, whatever the engine took it to mean.
		const played = (input: string) => byInput[input].action;
		expect(played('search the pantry shelf')).toEqual({ kind: 'turn', event_type: 'search' });
		expect(played('talk to alice')).toEqual({ kind: 'turn', event_type: 'talk' });
		expect(played('Where were you last night?')).toEqual({ kind: 'turn', event_type: 'ask' });
		expect(played('bye')).toEqual({ kind: 'turn', event_type: 'end_talk' });
		expect(played('go to living room')).toEqual({ kind: 'turn', event_type: 'move' });
		expect(played('accuse')).toEqual({ kind: 'turn', event_type: 'accuse_start' });
		// Free text in accuse mode answers the judge.
		expect(played('Bob did it: the cookie jar is empty.')).toEqual({
			kind: 'turn',
			event_type: 'accuse_failed'
		});
		expect(played('back')).toEqual({ kind: 'turn', event_type: 'accuse_back' });
		expect(played('accuse Alice took the cookies: the empty cookie jar, and the score sheet shows Bob was playing the board game.')).toEqual({
			kind: 'turn',
			event_type: 'accuse_failed'
		});
		expect(played('Nobody else could have.')).toEqual({ kind: 'turn', event_type: 'accuse_resolved' });
		// Going back after the judge probed it left the game exploring with two accusations; the view says so,
		// and the next line is a turn played in explore mode.
		const afterFailure = steps[PLAYED.indexOf('back') + 1];
		expect(afterFailure.mode_before).toBe('explore');
		expect(afterFailure.action).toEqual({ kind: 'turn', event_type: 'search' });
		expect(afterFailure.view).toContain('Mode: Exploring');
		expect(afterFailure.view).toContain('Accusations left: 2 of 3');
		expect(steps[PLAYED.indexOf('accuse')].view).toContain('Accusations left: 3 of 3');
		expect(steps[PLAYED.indexOf('Bob did it: the cookie jar is empty.')].view).toContain('`back` returns to exploring');
		// Every line was posted as typed.
		expect(steps.map((step) => step.input)).toEqual(PLAYED);

		// It opened as the browser does: the premise, then the arrival.
		expect(game.steps[0].view).toMatch(/Narrator: \[Mock\] The cookies vanished from the kitchen at noon\./);
		// `notebook` opens a screen in the browser: no echo, no turn. `help` is echoed.
		expect(game.transcript.some((entry: { text: string }) => entry.text === 'help')).toBe(true);
		expect(byInput['notebook'].action).toMatchObject({ kind: 'view', view: 'notebook' });
		expect(game.transcript.some((entry: { text: string }) => entry.text === 'notebook')).toBe(false);

		// Every call succeeded, and the investigator saw the mock narration.
		expect(steps.every((step) => !step.response || step.response.ok)).toBe(true);
		expect(steps.at(-1)?.view).toContain('[Mock]');
		expect(game.finalState.mode).toBe('ended');
	});

	it('writes a readable run folder', async () => {
		scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'mystery-playtest-'));
		const api = await signIn(BASE_URL, 'playtest-smoke-folder', 8);
		const game = await playGame({
			api,
			blueprint: { id: MOCK_BLUEPRINT_ID, title: MOCK_TITLE },
			investigator: scriptedInvestigator(INPUTS)
		});

		const dir = path.join(scratch, 'game-1');
		const summary = writeGameFolder({
			dir,
			game,
			blueprint: MOCK_BLUEPRINT,
			persona: 'scripted',
			narratorModel: 'mock',
			investigatorModel: 'script',
			callLogFile: null,
			wallMs: 1000
		});

		expect(summary).toMatchObject({
			outcome: 'win',
			stop_reason: 'ended',
			steps: PLAYED.length,
			parser_rejections: 4,
			failed_calls: 0,
			// One accusation closed unproven, the player explored again and then won.
			accusations_spent: 1,
			won_on_third_accusation: false,
			narrator_cost_usd: null,
			investigator_cost_usd: null
		});
		expect(summary.clues_found).toBeGreaterThan(0);
		expect(summary.clues_total).toBeGreaterThanOrEqual(summary.clues_found);

		const script = JSON.parse(fs.readFileSync(path.join(dir, 'script.json'), 'utf8'));
		expect(script.inputs).toEqual(PLAYED);
		expect(script.checkpoints).toHaveLength(PLAYED.length);
		expect(script.checkpoints[0]).toMatchObject({ mode: 'explore', talk_character: null });
		expect(fs.readFileSync(path.join(dir, 'steps.jsonl'), 'utf8').trim().split('\n')).toHaveLength(PLAYED.length);
		const transcript = fs.readFileSync(path.join(dir, 'transcript.md'), 'utf8');
		expect(transcript).toContain('**> talk to alice**');
		expect(transcript).toContain('- Outcome: win (stopped: ended)');
		expect(transcript).toContain('- Accusations spent: 1 of 3');
		expect(JSON.parse(fs.readFileSync(path.join(dir, 'summary.json'), 'utf8'))).toMatchObject({ accusations_spent: 1 });
	});

	it('replays a recorded game, and stops where the game no longer matches', async () => {
		const original = await playGame({
			api: await signIn(BASE_URL, 'playtest-replay-original', 8),
			blueprint: { id: MOCK_BLUEPRINT_ID, title: MOCK_TITLE },
			investigator: scriptedInvestigator(INPUTS)
		});

		const replayer = scriptedInvestigator(original.script, {
			checkpoints: original.checkpoints,
			end: original.endCheckpoint
		});
		const replay = await playGame({
			api: await signIn(BASE_URL, 'playtest-replay-same', 8),
			blueprint: { id: MOCK_BLUEPRINT_ID, title: MOCK_TITLE },
			investigator: replayer
		});
		expect(replay).toMatchObject({ stopReason: 'ended', result: 'win', divergence: null });
		expect(replay.script).toEqual(original.script);
		expect(replay.checkpoints).toEqual(original.checkpoints);
		expect(replay.endCheckpoint).toEqual(original.endCheckpoint);
		expect(replayer.clueDrift).toBeNull();

		// As if the recorded game had been talking to Bob, not Alice, before `bye`.
		const byeIndex = original.script.indexOf('bye');
		const tampered = original.checkpoints.map((checkpoint, index) =>
			index === byeIndex ? { ...checkpoint, talk_character: 'char-bob' } : checkpoint
		);
		const diverged = await playGame({
			api: await signIn(BASE_URL, 'playtest-replay-diverged', 8),
			blueprint: { id: MOCK_BLUEPRINT_ID, title: MOCK_TITLE },
			investigator: scriptedInvestigator(original.script, { checkpoints: tampered })
		});
		expect(diverged.stopReason).toBe('diverged');
		expect(diverged.script).toEqual(original.script.slice(0, byeIndex));
		expect(diverged.divergence).toEqual({
			step: byeIndex + 1,
			input: 'bye',
			differences: { talk_character: { expected: 'char-bob', actual: 'char-alice' } }
		});

		// The game is settled while the script has more to say...
		const endedEarly = await playGame({
			api: await signIn(BASE_URL, 'playtest-replay-ended-early', 8),
			blueprint: { id: MOCK_BLUEPRINT_ID, title: MOCK_TITLE },
			investigator: scriptedInvestigator([...original.script, 'Bob helped her.'], {
				checkpoints: [...original.checkpoints, { ...original.endCheckpoint, mode: 'accuse' }]
			})
		});
		expect(endedEarly).toMatchObject({ stopReason: 'diverged', result: 'win' });
		expect(endedEarly.divergence).toEqual({
			step: original.script.length + 1,
			input: 'Bob helped her.',
			differences: { mode: { expected: 'accuse', actual: 'ended' } }
		});

		// ...or the script runs out before the game is settled: after an accusation closed unproven, exploring again.
		const accusing = original.script.length - 2;
		const unsettled = await playGame({
			api: await signIn(BASE_URL, 'playtest-replay-unsettled', 8),
			blueprint: { id: MOCK_BLUEPRINT_ID, title: MOCK_TITLE },
			investigator: scriptedInvestigator(original.script.slice(0, accusing), {
				checkpoints: original.checkpoints.slice(0, accusing),
				end: original.endCheckpoint
			})
		});
		expect(unsettled.stopReason).toBe('diverged');
		expect(unsettled.divergence).toEqual({
			step: accusing + 1,
			input: null,
			differences: { mode: { expected: 'ended', actual: 'explore' } }
		});

		scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'mystery-playtest-'));
		const dir = path.join(scratch, 'game-1');
		const summary = writeGameFolder({
			dir,
			game: diverged,
			blueprint: MOCK_BLUEPRINT,
			persona: 'scripted',
			narratorModel: 'mock',
			investigatorModel: 'replay',
			callLogFile: null,
			wallMs: 1000,
			replay: { of: 'runs/x/game-1/script.json', clueDrift: null }
		});
		expect(summary).toMatchObject({
			stop_reason: 'diverged',
			replay_of: 'runs/x/game-1/script.json',
			divergence: diverged.divergence
		});
		const transcript = fs.readFileSync(path.join(dir, 'transcript.md'), 'utf8');
		expect(transcript).toContain('Replay of `runs/x/game-1/script.json`.');
		expect(transcript).toContain(
			`- Diverged: before step ${byeIndex + 1} (\`bye\`): talk_character was "char-bob", now "char-alice"`
		);
	});
});
