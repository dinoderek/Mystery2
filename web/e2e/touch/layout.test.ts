import { expect, test, type Page } from '@playwright/test';
import { signInAsTestProfile } from '../test-profile';
import { listOnlyMockCase, playedTurn, stubTurns } from '../session-helpers';
import { expectScreenFits, isInsideViewport, latestLineShowing } from '../layout-helpers';
import {
  createSessionCatalog,
  createSessionSummary,
  createTurnViewResponse,
} from '../../../tests/testkit/src/fixtures';

// Runs on the phone and tablet projects. Every in-scope screen is visited at
// the device's own size and its turn on its side, and on a phone at the
// smallest size the plan covers, 360 × 640, and on its side. Nothing presses a
// key. The on-screen keyboard cannot be shown in emulation: a smaller viewport
// height stands for it, and the page follows the resize through the visual
// viewport, as it does on a device. A real device is the operator's check.

interface Size {
  width: number;
  height: number;
}

function sizesFor(project: string, own: Size): Size[] {
  const turned = { width: own.height, height: own.width };
  return project === 'phone'
    ? [own, turned, { width: 360, height: 640 }, { width: 640, height: 360 }]
    : [own, turned];
}

const LONG_TITLE = 'The Mystery of the Very Long Locked Library and the Missing Golden Bookmark';

async function seedSessionLists(page: Page) {
  await page.route('**/api/game-sessions-list*', async (route) => {
    await route.fulfill({
      json: createSessionCatalog({
        in_progress: [
          createSessionSummary({ game_id: '00000000-0000-0000-0000-000000000041', mystery_title: LONG_TITLE }),
          createSessionSummary({ game_id: '00000000-0000-0000-0000-000000000042', mystery_available: false }),
        ],
        completed: [
          createSessionSummary({
            game_id: '00000000-0000-0000-0000-000000000043',
            mystery_title: LONG_TITLE,
            mode: 'ended',
            action_count: 0,
            outcome: 'win',
          }),
        ],
        counts: { in_progress: 2, completed: 1 },
      }),
    });
  });
}

test.beforeEach(async ({ page }) => {
  await listOnlyMockCase(page);
  await seedSessionLists(page);
  await signInAsTestProfile(page, 'touch-layout');
});

test('every screen fits the viewport, in portrait and landscape', async ({ page }, testInfo) => {
  const own = page.viewportSize();
  expect(own).not.toBeNull();

  const turns = await stubTurns(page, ({ input }) =>
    input === 'help'
      ? createTurnViewResponse({ view: 'help' })
      : playedTurn('search', 'You look around the kitchen.'),
  );

  for (const size of sizesFor(testInfo.project.name, own!)) {
    const at = `${size.width}×${size.height}`;
    await page.setViewportSize(size);

    await page.goto('/');
    await expect(page.getByTestId('menu-row-1')).toBeVisible();
    await expectScreenFits(page, `landing menu at ${at}`);

    await page.getByTestId('menu-row-1').tap();
    await expect(page.getByTestId('case-card-1')).toBeVisible();
    await expectScreenFits(page, `new-game list at ${at}`);

    await page.goto('/sessions/in-progress');
    await expect(page.getByTestId('session-row-1')).toBeVisible();
    await expectScreenFits(page, `in-progress list at ${at}`);

    await page.goto('/sessions/completed');
    await expect(page.getByTestId('session-row-1')).toBeVisible();
    await expectScreenFits(page, `completed list at ${at}`);

    await page.goto('/');
    await page.getByTestId('menu-row-1').tap();
    await page.getByTestId('case-card-1').tap();
    await expect(page).toHaveURL(/\/session$/);
    await expect(page.getByTestId('begin-investigation-prompt')).toBeVisible();
    await expectScreenFits(page, `session opening at ${at}`);

    await page.getByTestId('begin-investigation-prompt').tap();
    const input = page.locator('input[type="text"]');
    await expect(input).toBeVisible();
    await expectScreenFits(page, `session at ${at}`);

    const status = page.getByTestId('status-line');
    const send = page.getByTestId('send-button');
    const act = page.getByTestId('act-button');
    const inputBox = (await input.boundingBox())!;
    const statusBox = (await status.boundingBox())!;
    for (const button of [act, send]) {
      const box = (await button.boundingBox())!;
      expect(box.y).toBeCloseTo(statusBox.y, 0);
      expect(box.y + box.height).toBeLessThanOrEqual(inputBox.y);
    }
    await status.tap();
    const details = page.locator('#session-status-details');
    await expect(details).toBeInViewport();
    const detailsBox = (await details.boundingBox())!;
    expect(detailsBox.y + detailsBox.height).toBeLessThan(statusBox.y);
    expect(await input.boundingBox()).toEqual(inputBox);
    await status.tap();
    await expect(details).toBeHidden();

    // The notebook, on each of its sections.
    await page.getByRole('button', { name: /CLUES:/ }).tap();
    const notebook = page.getByRole('dialog', { name: 'CASE NOTEBOOK' });
    await expect(notebook).toBeVisible();
    for (const tab of await notebook.getByRole('tab').all()) {
      await tab.tap();
      await expect(tab).toHaveAttribute('aria-selected', 'true');
      await expectScreenFits(page, `notebook at ${at}`);
    }
    const close = notebook.getByRole('button', { name: '[ CLOSE ]' });
    await expect(close).toBeInViewport();
    await close.tap();
    await expect(notebook).toBeHidden();

    // Help.
    await input.fill('help');
    await page.getByTestId('send-button').tap();
    const help = page.getByText('COMMAND REFERENCE');
    await expect(help).toBeVisible();
    await expectScreenFits(page, `help at ${at}`);
    await expect(page.getByRole('button', { name: '[ CLOSE ]' })).toBeInViewport();
    await page.getByRole('button', { name: '[ CLOSE ]' }).tap();
    await expect(help).toBeHidden();
  }

  expect(turns.length).toBeGreaterThan(0);
});

// On iOS the keyboard shrinks the visual viewport and leaves the layout
// viewport, `innerHeight` and `dvh` as they were, often scrolling the page so
// the visual viewport sits below the top. Emulation cannot do that, so the page
// is given a visual viewport the test controls.
test('the screen follows the visual viewport when only it shrinks', async ({ page }) => {
  await page.addInitScript(() => {
    // Follows the window until the test shrinks it.
    const target = new EventTarget();
    let shrunk: { height: number; offsetTop: number } | null = null;
    const fake = Object.assign(target, { scale: 1 });
    Object.defineProperties(fake, {
      height: { get: () => shrunk?.height ?? window.innerHeight },
      width: { get: () => window.innerWidth },
      offsetTop: { get: () => shrunk?.offsetTop ?? 0 },
    });
    Object.defineProperty(window, 'visualViewport', { value: fake, configurable: true });
    (window as unknown as { __shrink: (height: number, offsetTop: number) => void }).__shrink = (height, offsetTop) => {
      shrunk = { height, offsetTop };
      target.dispatchEvent(new Event('resize'));
    };
  });
  await stubTurns(page, () =>
    playedTurn('search', 'Clue after clue.\n'.repeat(12), {
      more: [{ text: 'LAST LINE OF THE STORY', speaker: { kind: 'narrator', key: 'narrator', label: 'Narrator' } }],
    }),
  );

  await page.setViewportSize({ width: 360, height: 640 });
  await page.goto('/');
  await page.getByTestId('menu-row-1').tap();
  await page.getByTestId('case-card-1').tap();
  await page.getByTestId('begin-investigation-prompt').tap();
  const input = page.locator('input[type="text"]');
  await input.fill('search');
  await page.getByTestId('send-button').tap();
  const latest = page.getByText('LAST LINE OF THE STORY');
  // At once, while the smooth scroll to the new line is still moving: a keyboard
  // reopens as each turn lands, because the input takes focus back.
  await expect(latest).toBeAttached();

  // The keyboard takes 300 px and the page is scrolled 40 px down: `innerHeight` stays 640.
  await page.evaluate(() => (window as unknown as { __shrink: (h: number, t: number) => void }).__shrink(300, 40));
  expect(await page.evaluate(() => window.innerHeight)).toBe(640);
  await expect.poll(() => isInsideViewport(page, { locator: 'input[type="text"]' })).toBe(true);
  await expect.poll(() => isInsideViewport(page, 'send-button')).toBe(true);
  await expect.poll(() => isInsideViewport(page, 'page-narration')).toBe(true);
  await expect.poll(() => latestLineShowing(page, latest)).toBe(true);
  expect((await page.getByTestId('scene-pane').boundingBox())?.height ?? 0).toBeLessThanOrEqual(1);

  // A pinch-zoom shrinks the visual viewport too, and must not re-lay the screen out.
  await page.evaluate(() => {
    const vv = window.visualViewport as unknown as { scale: number };
    vv.scale = 2;
    (window as unknown as { __shrink: (h: number, t: number) => void }).__shrink(320, 0);
  });
  await expect.poll(async () => (await page.getByTestId('scene-pane').boundingBox())?.height ?? 0).toBeGreaterThan(90);
});
