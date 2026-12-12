import { expect, test, type Page } from '@playwright/test';
import { listOnlyMockCase } from '../session-helpers';
import { signInAsTestProfile } from '../test-profile';

async function startCase(page: Page) {
	await page.goto('/');
	await page.getByTestId('menu-row-1').tap();
	await page.getByTestId('case-card-1').tap();
	await expect(page.getByTestId('begin-investigation-prompt')).toBeVisible();
}

async function dragByTouch(page: Page, x: number, y: number, dx: number) {
	const cdp = await page.context().newCDPSession(page);
	try {
		await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
		await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + dx, y }] });
		await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
	} finally {
		await cdp.detach();
	}
}

test('keeps the dragged divider and transcript styling for the profile', async ({ page }) => {
	await page.setViewportSize({ width: 1194, height: 834 });
	await listOnlyMockCase(page);
	await signInAsTestProfile(page, 'reading-display');
	await startCase(page);

	const divider = page.getByRole('separator', { name: 'Resize text and image' });
	await expect(divider).toHaveAttribute('aria-disabled', 'false');
	await expect(divider).toHaveAttribute('aria-valuenow', '50');
	const box = (await divider.boundingBox())!;
	const art = page.getByTestId('scene-pane');
	expect((await art.boundingBox())!.width).toBeCloseTo(575, 0);
	const saveSplit = page.waitForResponse((response) => response.url().endsWith('/api/profile-display') && response.request().method() === 'POST');
	await dragByTouch(page, box.x + box.width / 2, box.y + box.height / 2, 172);
	expect((await saveSplit).ok()).toBe(true);
	await expect(divider).toHaveAttribute('aria-valuenow', '65');
	expect((await art.boundingBox())!.width).toBeCloseTo(402.5, 0);

	await page.goto('/settings');
	await expect(page.getByRole('slider', { name: /Text width/ })).toHaveValue('65');
	await page.getByRole('slider', { name: /Text size/ }).fill('22');
	await page.getByRole('combobox', { name: 'Font', exact: true }).selectOption('serif');
	await page.getByRole('combobox', { name: 'Style', exact: true }).selectOption('bold-italic');
	await page.getByText('Use custom text colour').tap();
	await page.getByLabel('Text colour', { exact: true }).fill('#e3f2aa');
	await page.getByRole('button', { name: '[ SAVE DISPLAY ]' }).tap();
	await expect(page.getByText('Reading display saved.')).toBeVisible();

	await startCase(page);
	const narration = page.getByTestId('page-narration');
	const message = narration.locator('.terminal-message').first();
	await expect(divider).toHaveAttribute('aria-valuenow', '65');
	await expect(message).toHaveCSS('font-size', '22px');
	await expect(message).toHaveCSS('font-family', 'Georgia, serif');
	await expect(message).toHaveCSS('font-weight', '700');
	await expect(message).toHaveCSS('font-style', 'italic');
	await expect(message).toHaveCSS('color', 'rgb(227, 242, 170)');

	await page.setViewportSize({ width: 834, height: 1194 });
	await expect(divider).toBeHidden();
	expect((await art.boundingBox())!.y).toBeLessThan((await narration.boundingBox())!.y);
	await page.setViewportSize({ width: 1194, height: 834 });
	await expect(divider).toHaveAttribute('aria-valuenow', '65');
});
