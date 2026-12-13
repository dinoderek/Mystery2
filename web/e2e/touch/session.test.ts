import { expect, test } from '@playwright/test';
import type { GameTurnRequest } from '@my2/shared';
import { listOnlyMockCase } from '../session-helpers';
import { openNewProfileForm } from '../test-profile';

// Runs on the phone and tablet projects: the mock case played to a win against
// the real server and its mock narrator, from signing in to reviewing the
// finished game, by touch and text entry only. Nothing presses a key. `fill`
// sends input events only, a line is submitted by [ SEND ] or by the form's own
// submit event, and a page-level listener proves that no keydown reached the
// page.
//
// The win is the shortest the case allows: the crumbs that lead to the pantry
// shelf, the empty jar there, Bob cleared by his score sheet, and Alice accused
// citing the jar and the sheet (`blueprints/clue-graph/mock-case.json`).

test('a player plays a whole case to its end by touch and text entry only', async ({ page }) => {
  await page.addInitScript(() => {
    const keys: string[] = [];
    (window as unknown as { __keys: string[] }).__keys = keys;
    window.addEventListener('keydown', (event) => keys.push(event.key), true);
  });
  await listOnlyMockCase(page);
  const lines: GameTurnRequest['input'][] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().includes('/api/game-turn')) lines.push((request.postDataJSON() as GameTurnRequest).input);
  });

  // Sign in through the picker, and start the case.
  await page.goto('/login');
  await openNewProfileForm(page, 'tap');
  await page.locator('#profile-name').fill(`touch-play-${crypto.randomUUID().slice(0, 8)}`);
  await page.getByTestId('reading-age-select').selectOption('8');
  await page.getByRole('button', { name: '[ START ]' }).tap();
  await expect(page).toHaveURL(/\/$/);
  await page.getByTestId('menu-row-1').tap();
  await page.getByTestId('case-card-1').tap();
  await expect(page).toHaveURL(/\/session$/);

  // Begin by tapping the prompt.
  await page.getByTestId('begin-investigation-prompt').tap();
  await expect(page.getByTestId('begin-investigation-prompt')).toBeHidden();
  // What the narrator says, not a clue toast or the notebook repeating it.
  const narration = page.getByTestId('page-narration');
  await expect(narration.getByText(/You arrive at Kitchen/)).toBeVisible();

  const input = page.locator('input[type="text"]');
  const form = page.locator('form');
  await expect(input).toBeVisible();

  // The input is made for the on-screen keyboard, and is not focused for it.
  await expect(input).toHaveAttribute('enterkeyhint', 'send');
  await expect(input).toHaveAttribute('autocapitalize', 'off');
  await expect(input).toHaveAttribute('autocomplete', 'off');
  const fontSize = await input.evaluate((element) => parseFloat(getComputedStyle(element).fontSize));
  expect(fontSize).toBeGreaterThanOrEqual(16);
  await expect(input).not.toBeFocused();

  // Send a line with [ SEND ]; the input takes focus back once the turn is done.
  await input.tap();
  await expect(input).toBeFocused();
  await input.fill('look around');
  await page.getByTestId('send-button').tap();
  await expect(narration.getByText(/A trail of cookie crumbs runs from the pantry/)).toBeVisible();
  await input.fill('search the pantry shelf');
  await page.getByTestId('send-button').tap();
  await expect(narration.getByText(/The cookie jar on the pantry shelf is empty/)).toBeVisible();
  await expect(input).toBeFocused();

  // Open the action menu at Go via the keyboard's action key, then tap a place.
  await input.fill('move');
  await form.evaluate((element: HTMLFormElement) => element.requestSubmit());
  const move = page.getByRole('dialog', { name: 'What do you want to do?' });
  await expect(move.getByRole('button', { name: /Kitchen Alice You are here/ })).toBeDisabled();
  await move.getByRole('button', { name: /Living Room Bob Unvisited/ }).tap();
  await expect(narration.getByText(/You arrive at Living Room/)).toBeVisible();
  // [ ACT ] opens at Talk with Bob here; the Search tab looks around the room.
  await page.getByTestId('act-button').tap();
  await expect(move.getByRole('tab', { name: 'Talk' })).toHaveAttribute('aria-selected', 'true');
  await move.getByRole('tab', { name: 'Search' }).tap();
  await move.getByRole('button', { name: /Look around the room/ }).tap();
  await expect(narration.getByText(/score sheet shows a move written in Bob's handwriting/)).toBeVisible();

  // Page back through the transcript, and return to the live page.
  const label = page.getByTestId('page-label');
  await expect(label).toHaveText('Living Room');
  await page.getByTestId('page-prev').tap();
  await expect(label).toHaveText('Kitchen');
  await page.getByTestId('page-latest').tap();
  await expect(label).toHaveText('Living Room');

  await input.fill('move');
  await page.getByTestId('send-button').tap();
  await expect(move.getByRole('button', { name: /Kitchen Alice Visited 1 location ago/ })).toBeVisible();
  await move.getByRole('button', { name: '[ CLOSE ]' }).tap();

  await input.fill('talk');
  await page.getByTestId('send-button').tap();
  const talk = page.getByRole('dialog', { name: 'What do you want to do?' });
  await expect(talk.getByRole('tab', { name: 'Talk' })).toHaveAttribute('aria-selected', 'true');
  await expect(talk.getByRole('button', { name: 'Alice' })).toHaveCount(0);
  await talk.getByRole('button', { name: 'Bob' }).tap();
  await expect(input).toHaveAttribute('placeholder', '> Talk mode...');
  await page.getByRole('button', { name: '[ END TALK ]' }).tap();
  await expect(input).toHaveAttribute('placeholder', '> Explore mode...');

  // Full status opens above the controls and closes when the player taps away.
  const status = page.getByTestId('status-line');
  const details = page.locator('#session-status-details');
  await status.tap();
  await expect(status).toHaveAttribute('aria-expanded', 'true');
  await expect(details).toBeVisible();
  await expect(details).toHaveText(/Living Room · Bob · ACTIONS: \d+ · ACCUSATIONS: 3/);
  await input.tap();
  await expect(status).toHaveAttribute('aria-expanded', 'false');
  await expect(details).toBeHidden();

  // The notebook, from the status bar, with no key hints and a tappable close.
  await page.getByRole('button', { name: /CLUES:/ }).tap();
  const notebook = page.getByRole('dialog', { name: 'CASE NOTEBOOK' });
  await expect(notebook).toBeVisible();
  await expect(notebook.getByText('Tab close')).toBeHidden();
  await notebook.getByRole('tab', { name: /People/i }).tap();
  await expect(notebook.getByRole('tab', { name: /People/i })).toHaveAttribute('aria-selected', 'true');
  await notebook.getByRole('button', { name: '[ CLOSE ]' }).tap();
  await expect(notebook).toBeHidden();

  // Help, typed, with no key hints and a tappable close.
  await input.fill('help');
  await page.getByTestId('send-button').tap();
  const help = page.getByText('COMMAND REFERENCE');
  await expect(help).toBeVisible();
  await expect(page.getByText('PageUp / PageDown')).toBeHidden();
  await page.getByRole('button', { name: '[ CLOSE ]' }).tap();
  await expect(help).toBeHidden();

  // Back out of a new accusation, then start one from the action menu again.
  const startAccusation = async () => {
    await page.getByTestId('act-button').tap();
    await move.getByRole('tab', { name: 'Accuse' }).tap();
    await move.getByRole('button', { name: 'Start accusation' }).tap();
    await expect(input).toHaveAttribute('placeholder', '> Accuse mode...');
  };
  await startAccusation();
  await page.getByRole('button', { name: '[ BACK ]' }).tap();
  await expect(input).toHaveAttribute('placeholder', '> Explore mode...');
  await expect(status).toContainText('ACCUSATIONS: 3');

  await startAccusation();
  await expect(narration.getByText(/Who did it, and how do you know\?/)).toBeVisible();
  await input.fill('Alice did it: the cookie jar is empty, and the score sheet shows Bob was playing the board game.');
  await form.evaluate((element: HTMLFormElement) => element.requestSubmit());
  // The judge probes once; with the whole argument made, it rules.
  await expect(narration.getByText(/How was it done, and when\?/)).toBeVisible();
  await input.fill('Nobody else could have.');
  await page.getByTestId('send-button').tap();
  await expect(narration.getByText(/You solved it! Alice did it\./)).toBeVisible();
  await expect(page.getByTestId('return-to-list-prompt')).toBeVisible();

  // Review the notebook from the end state, then go back to the mystery list.
  await page.getByTestId('review-notebook-button').tap();
  await expect(notebook).toBeVisible();
  await notebook.getByRole('button', { name: '[ CLOSE ]' }).tap();
  await expect(notebook).toBeHidden();
  await page.getByTestId('return-to-list-button').tap();
  await expect(page).toHaveURL(/\/$/);

  // The game is finished: it is in the completed list, and reopens read-only.
  await page.getByTestId('menu-row-3').tap();
  await expect(page).toHaveURL(/\/sessions\/completed$/);
  await expect(page.getByText(/Outcome: Solved/)).toBeVisible();
  await page.getByTestId('session-row-1').tap();
  await expect(page).toHaveURL(/\/session$/);
  await expect(narration.getByText(/You solved it! Alice did it\./)).toBeVisible();
  await expect(page.getByTestId('return-to-list-prompt')).toBeVisible();
  await page.getByTestId('return-to-list-button').tap();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByTestId('menu-row-1')).toBeVisible();

  // Typed lines and tapped choices reached the same turn endpoint.
  expect(lines).toEqual([
    'look around',
    'search the pantry shelf',
    'move',
    { type: 'move', destination: 'loc-living-room' },
    { type: 'search', spot: null },
    'move',
    'talk',
    { type: 'talk', character_id: 'char-bob' },
    'bye',
    'help',
    'accuse',
    'back',
    'accuse',
    'Alice did it: the cookie jar is empty, and the score sheet shows Bob was playing the board game.',
    'Nobody else could have.',
  ]);
  expect(await page.evaluate(() => (window as unknown as { __keys: string[] }).__keys)).toEqual([]);
});
