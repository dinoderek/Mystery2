import { expect, test } from '@playwright/test';
import { signInAsTestProfile } from '../test-profile';
import { listOnlyMockCase, playedTurn, stubTurns } from '../session-helpers';
import { isInsideViewport, latestLineShowing } from '../layout-helpers';

// Runs on the phone and tablet projects. The art pane gives way as the
// on-screen keyboard takes the height, and comes back when it goes; this proves
// the scene in it survives that, so this file renders 3D, which the rest of the
// suite turns off (`playwright.config.ts`).
test.use({ launchOptions: { args: [] } });

test.beforeEach(async ({ page }) => {
  await listOnlyMockCase(page);
  await signInAsTestProfile(page, 'touch-scene-resize');
});

test('the input and the latest narration stay visible as the viewport shrinks', async ({ page }) => {
  const lines = Array.from({ length: 12 }, (_, i) => `Clue number ${i + 1} is somewhere in the kitchen cupboards.`);
  await stubTurns(page, () =>
    playedTurn('search', lines.join('\n'), { more: [{ text: 'LAST LINE OF THE STORY', speaker: { kind: 'narrator', key: 'narrator', label: 'Narrator' } }] }),
  );

  // The art pane going to nothing and coming back must not break the scene.
  const failures: string[] = [];
  page.on('pageerror', (error) => failures.push(error.message));
  // A missing image is not the scene failing: the mock case ships no art files.
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) failures.push(message.text());
  });

  await page.setViewportSize({ width: 360, height: 640 });
  await page.goto('/');
  await page.getByTestId('menu-row-1').tap();
  await page.getByTestId('case-card-1').tap();
  await page.getByTestId('begin-investigation-prompt').tap();
  const input = page.locator('input[type="text"]');
  await input.fill('look around');
  await page.getByTestId('send-button').tap();
  const latest = page.getByText('LAST LINE OF THE STORY');
  await expect(latest).toBeVisible();
  await expect.poll(() => latestLineShowing(page, latest)).toBe(true);

  // The art is there on a tall screen, and gives way as the keyboard takes the height.
  const art = page.getByTestId('scene-pane');
  await expect.poll(async () => (await art.boundingBox())?.height ?? 0).toBeGreaterThan(100);

  for (const height of [640, 420, 300]) {
    // `setViewportSize` resizes the visual viewport, as the keyboard does on a device.
    await page.setViewportSize({ width: 360, height });
    await expect.poll(() => isInsideViewport(page, { locator: 'input[type="text"]' })).toBe(true);
    await expect.poll(() => isInsideViewport(page, 'send-button')).toBe(true);
    await expect.poll(() => latestLineShowing(page, latest)).toBe(true);
    await expect.poll(() => isInsideViewport(page, 'page-narration')).toBe(true);
  }

  // At the height the keyboard leaves, the art has given up its space.
  expect((await art.boundingBox())?.height ?? 0).toBeLessThanOrEqual(1);

  // And it returns when the keyboard goes.
  await page.setViewportSize({ width: 360, height: 640 });
  await expect.poll(async () => (await art.boundingBox())?.height ?? 0).toBeGreaterThan(100);
  expect(failures).toEqual([]);
});
