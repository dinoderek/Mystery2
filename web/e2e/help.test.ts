import { expect, test, type Page } from '@playwright/test';
import { signInAsTestProfile } from './test-profile';
import { confirmOpening, stubTurns } from './session-helpers';
import {
  NARRATOR_SPEAKER as narratorSpeaker,
  EMPTY_CATALOG,
  createBlueprintSummary,
  createNarrationEvent,
  createGameStartResponse,
  createTurnRefusedResponse,
  createTurnViewResponse,
} from '../../tests/testkit/src/fixtures';

async function bootstrapSession(page: Page) {
  await signInAsTestProfile(page);

  await page.route('**/api/game-sessions-list*', async (route) => {
    await route.fulfill({ json: EMPTY_CATALOG });
  });

  await page.route('**/api/blueprints-list*', async (route) => {
    await route.fulfill({
      json: { blueprints: [createBlueprintSummary({ title: 'B1', one_liner: '1' })] },
    });
  });

  await page.route('**/api/game-start*', async (route) => {
    await route.fulfill({
      json: createGameStartResponse({
        narration_events: [
          createNarrationEvent({
            narration_parts: [{ text: 'You enter the kitchen.', speaker: narratorSpeaker }],
          }),
        ],
      }),
    });
  });

  await page.goto('/');
  await expect(page.getByText('1. Start a new game')).toBeVisible();
  await page.keyboard.press('1');
  await expect(page.getByText('B1')).toBeVisible();
  await page.keyboard.press('1');
  await expect(page).toHaveURL(/.*\/session/);
  await confirmOpening(page);
}

test.describe('Help and inline guidance', () => {
  test('keeps unrecognized guidance inline and brief', async ({ page }) => {
    await stubTurns(page, () =>
      createTurnRefusedResponse({
        hint: "Commands: move to/go to <location>, talk to <character>, search, accuse [statement], locations, characters, notebook, help, quit. Type 'help' for details.",
      }),
    );
    await bootstrapSession(page);

    const input = page.locator('input[type="text"]');
    await input.fill('fly to moon');
    await input.press('Enter');

    await expect(
      page.getByText(/Commands: move to\/go to <location>, talk to <character>, search, accuse \[statement\], locations, characters, notebook, help, quit/),
    ).toBeVisible();
    await expect(page.getByRole('heading', { name: 'COMMAND REFERENCE' })).toBeHidden();
  });

  test('opens detailed help modal with aliases on help command', async ({ page }) => {
    await stubTurns(page, () => createTurnViewResponse({ view: 'help' }));
    await bootstrapSession(page);

    const input = page.locator('input[type="text"]');
    await input.fill('help');
    await input.press('Enter');

    await expect(page.getByRole('heading', { name: 'COMMAND REFERENCE' })).toBeVisible();
    await expect(page.getByText(/travel to/)).toBeVisible();
    await expect(page.getByText(/where can i go/)).toBeVisible();
    await expect(page.getByText(/quit \/ exit/)).toBeVisible();
    // The rule: three accusations, argued with the judge, and back free until the judge weighs the case.
    await expect(page.getByRole('listitem').filter({ hasText: /Tell the judge who did it.*three accusations/s })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'ACCUSE MODE' })).toBeVisible();
    await expect(page.getByRole('listitem').filter({ hasText: /free until the judge has weighed\s+your case/ })).toBeVisible();

    await page.locator('button:has-text("[ CLOSE ]")').click();
    await expect(page.getByRole('heading', { name: 'COMMAND REFERENCE' })).toBeHidden();
  });

  test('closes on Escape', async ({ page }) => {
    await stubTurns(page, () => createTurnViewResponse({ view: 'help' }));
    await bootstrapSession(page);
    const heading = page.getByRole('heading', { name: 'COMMAND REFERENCE' });

    const input = page.locator('input[type="text"]');
    await input.fill('help');
    await input.press('Enter');
    await expect(heading).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(heading).toBeHidden();
  });

  test('gives way to the notebook on Tab, which then closes on Escape', async ({ page }) => {
    await stubTurns(page, () => createTurnViewResponse({ view: 'help' }));
    await bootstrapSession(page);
    const heading = page.getByRole('heading', { name: 'COMMAND REFERENCE' });

    const input = page.locator('input[type="text"]');
    await input.fill('help');
    await input.press('Enter');
    await expect(heading).toBeVisible();

    await page.keyboard.press('Tab');
    await expect(heading).toBeHidden();
    await expect(page.getByRole('dialog')).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toBeHidden();
    await expect(heading).toBeHidden();
  });
});
