import { expect, test } from '@playwright/test';
import { listOnlyMockCase } from '../session-helpers';
import { signInAsTestProfile } from '../test-profile';

test('filters notebook clues and follows a retraction link by touch', async ({ page }) => {
  await signInAsTestProfile(page, 'touch-notebook');
  await listOnlyMockCase(page);
  await page.goto('/');
  await page.getByTestId('menu-row-1').tap();
  await page.getByTestId('case-card-1').tap();
  await page.getByTestId('begin-investigation-prompt').tap();

  const input = page.locator('input[type="text"]');
  for (const line of [
    'go to living room',
    'look around',
    'go to kitchen',
    'talk to Alice',
    'Look at this: clue_score_sheet',
  ]) {
    await input.fill(line);
    const response = page.waitForResponse((answer) => answer.url().endsWith('/api/game-turn'));
    await page.getByTestId('send-button').tap();
    expect((await response).ok()).toBe(true);
  }

  await page.getByText('tap to open your notebook').tap();
  const panel = page.getByRole('tabpanel', { name: 'CLUES' });
  await panel.getByRole('button', { name: 'New', exact: true }).tap();
  await expect(panel.getByText('New this turn', { exact: true })).toBeVisible();
  await expect(panel.getByRole('button', { name: /now says/ })).toHaveCount(0);

  await panel.getByRole('button', { name: 'Taken back', exact: true }).tap();
  const link = panel.getByRole('button', { name: /now says/ });
  await expect(link).toBeVisible();
  expect((await link.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  await link.tap();
  await expect(panel.getByRole('button', { name: 'All', exact: true })).toHaveAttribute('aria-pressed', 'true');
  const replacement = panel.locator('#notebook-clue-alice_takes_back');
  await expect(replacement).toBeFocused();
  await expect(replacement).toBeInViewport();
});
