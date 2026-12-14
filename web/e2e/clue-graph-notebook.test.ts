import { expect, test } from '@playwright/test';
import { clueGraphCaseId } from '@my2/shared';
import { signInAsTestProfile } from './test-profile';
import { listOnlyMockCase } from './session-helpers';

// The greenhouse clue-graph case on the real server and the mock narrator: the
// notebook lists a lead marked new, then shows a statement as taken back.
test('the notebook shows a new lead, then a statement taken back', async ({ page }, testInfo) => {
  await signInAsTestProfile(page, 'clue-graph-notebook', 7);
  const catalog = await (await page.request.get('/api/blueprints-list')).json();
  const index = catalog.blueprints.findIndex(
    (entry: { id: string }) => entry.id === clueGraphCaseId('greenhouse-prizewinner'),
  );
  expect(index).toBeGreaterThanOrEqual(0);

  await page.goto('/');
  await expect(page.getByText('1. Start a new game', { exact: true })).toBeVisible();
  await page.keyboard.press('1');
  await expect(
    page.getByText('The Smashed Prize Pumpkin', { exact: true }),
  ).toBeVisible();
  await page.keyboard.press(String(index + 1));
  await expect(page).toHaveURL(/\/session/);
  await expect(page.getByTestId('begin-investigation-prompt')).toBeVisible();
  await page.keyboard.press('Enter');
  const input = page.locator('input[type="text"]');
  await expect(input).toBeVisible();

  async function play(line: string) {
    const sent = page.waitForResponse((response) => response.url().endsWith('/api/game-turn'));
    await input.fill(line);
    await input.press('Enter');
    expect((await sent).status()).toBe(200);
  }

  const leads = page.getByTestId('notebook-leads');
  async function openClues() {
    await page.keyboard.press('Tab');
    await page.getByRole('tab', { name: 'CLUES' }).click();
  }

  // Before anything is played, the people to meet are leads, each new.
  await openClues();
  await expect(leads.getByText('You have not talked to Mr. Thorne yet.')).toBeVisible();
  await expect(leads.getByText('[ NEW ]').first()).toBeVisible();
  await page.keyboard.press('Escape');

  await play('look around');
  await play('go to the garden');
  await play('talk to Mr. Thorne');
  await openClues();
  await expect(leads.getByText('Mr. Thorne may know more.')).toBeVisible();
  await expect(leads.locator('li', { hasText: 'Mr. Thorne may know more.' }).getByText('[ NEW ]')).toBeVisible();
  const panel = page.getByRole('tabpanel', { name: 'CLUES' });
  await expect(panel.getByText('Taken back', { exact: true })).toHaveCount(1); // the chip
  await expect(panel.getByText('Said', { exact: true }).first()).toBeVisible();
  await expect(panel.getByText('Found', { exact: true }).first()).toBeVisible();
  await expect(panel.getByText('Held', { exact: true }).first()).toBeVisible();
  await expect(panel.getByText('New this turn', { exact: true }).first()).toBeVisible();
  await page.keyboard.press('Escape');

  // Showing the boot prints makes him take back what he said; the lead is spent.
  await play('These are your boot prints: clue_boot_prints');
  await openClues();
  await panel.getByRole('button', { name: 'New', exact: true }).click();
  await expect(panel.getByText('New this turn', { exact: true }).first()).toBeVisible();
  await expect(panel.getByText('Held', { exact: true })).toHaveCount(0);
  await expect(panel.getByRole('button', { name: /broken by/ })).toHaveCount(0);

  await panel.getByRole('button', { name: 'Taken back', exact: true }).click();
  const takenBack = panel.getByRole('listitem').filter({ has: page.getByText('Taken back', { exact: true }) });
  await expect(takenBack).toHaveCount(1);
  await expect(takenBack.getByRole('button', { name: /now says/ })).toBeVisible();
  await expect(takenBack.getByRole('button', { name: /broken by/ })).toBeInViewport();
  await expect(panel.getByRole('group', { name: 'Filter clues' })).toBeInViewport();
  const screenshot = testInfo.outputPath('notebook-age-seven.png');
  await page.getByRole('dialog', { name: /case notebook/i }).screenshot({ path: screenshot, animations: 'disabled' });
  await testInfo.attach('notebook-age-seven', { path: screenshot, contentType: 'image/png' });

  await panel.getByRole('button', { name: 'All', exact: true }).click();
  await page.setViewportSize({ width: 1100, height: 480 });
  const link = takenBack.getByRole('button', { name: /broken by/ });
  const linkedEvidence = panel.locator('#notebook-clue-clue_boot_prints');
  await link.scrollIntoViewIfNeeded();
  await expect(linkedEvidence).not.toBeInViewport();
  await link.click();
  await expect(linkedEvidence).toBeFocused();
  await expect(linkedEvidence).toBeInViewport();
  await expect(leads.getByText('Mr. Thorne may know more.')).toHaveCount(0);
  await expect(page.getByText('[ NEW ]')).toHaveCount(0);
  await expect(page.locator('#nb-panel')).not.toContainText(/clue_graph|"truth"/);
});

test('the notebook shows both ends of a held link and the toast gives a neutral hint', async ({ page }) => {
  await signInAsTestProfile(page, 'authored-notebook-links', 7);
  await listOnlyMockCase(page);
  await page.goto('/');
  await page.getByTestId('menu-row-1').click();
  await page.getByTestId('case-card-1').click();
  await expect(page).toHaveURL(/\/session/);
  await page.getByTestId('begin-investigation-prompt').click();

  const input = page.locator('input[type="text"]');
  async function play(line: string) {
    const response = page.waitForResponse((answer) => answer.url().endsWith('/api/game-turn'));
    await input.fill(line);
    await input.press('Enter');
    expect((await response).ok()).toBe(true);
  }

  const hint = page.getByText('This connects to something in your notebook', { exact: true });
  await play('talk to Alice');
  await expect(hint).toHaveCount(0);
  await play('bye');
  await play('go to living room');
  await play('look around');
  await expect(hint).toHaveCount(0);
  await play('talk to Bob');
  await expect(hint).toBeVisible();
  await expect(hint.locator('..')).toHaveText(/^✦ NEW CLUES? DISCOVERED\s*This connects to something in your notebook\s*tap to open your notebook$/);
  await hint.click();

  const panel = page.getByRole('tabpanel', { name: 'CLUES' });
  const alice = panel.locator('#notebook-clue-alice_blames_bob');
  const bob = panel.locator('#notebook-clue-bob_alibi');
  const scoreSheet = panel.locator('#notebook-clue-clue_score_sheet');
  await expect(alice.getByRole('button', { name: /^doesn't fit/ })).toBeVisible();
  await expect(bob.getByRole('button', { name: /^doesn't fit/ })).toBeVisible();
  await expect(bob.getByRole('button', { name: /^backed up by/ })).toBeVisible();
  await expect(scoreSheet.getByRole('button', { name: /^backed up by/ })).toBeVisible();
  await expect(scoreSheet.getByText('Confirmed', { exact: true })).toBeVisible();

  const conflictFilter = panel.getByRole('button', { name: "Doesn't fit", exact: true });
  await conflictFilter.click();
  await expect(conflictFilter).toHaveAttribute('aria-pressed', 'true');
  await expect(alice.getByText("Doesn't fit", { exact: true })).toBeVisible();
  await expect(bob.getByText("Doesn't fit", { exact: true })).toBeVisible();
  await expect(scoreSheet).toHaveCount(0);
});
