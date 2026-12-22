import { expect, test } from '@playwright/test';
import { as, button, crumbs, mapIsDrawn, open, ready } from './helpers.ts';

test('drills from the constituency down to one house', async ({ page }) => {
  const clean = await open(page); await mapIsDrawn(page); await expect(crumbs(page)).toHaveText('160 Dharmavaram');
  const row = (s: string) => page.locator('.panel .list button').filter({ hasText: s }).first();
  await row('Dharmavaram').click(); await row('Dharmavaram (M)').click(); await expect(page.getByRole('heading', { name: 'Wards' })).toBeVisible();
  await row('Ward 1').click(); await expect(crumbs(page)).toHaveText('Ward 1'); await row('Booth').click(); await expect(crumbs(page)).toHaveText(/^Booth \d+$/);
  await page.locator('.panel .list button').filter({ hasText: /[1-9]\d* buildings/ }).first().click(); await page.locator('.houses button').first().click(); await expect(crumbs(page)).toHaveText('House 1'); await expect(page.locator('.crumbs li')).toHaveCount(9); clean();
});

test('replays a day and keeps streets apart from visits', async ({ page }) => {
  const clean = await open(page, 'replay'); const clock = page.locator('.time output'), t0 = await clock.textContent(); await button(page, 'Play').click(); await expect(clock).not.toHaveText(t0!); await button(page, 'Pause').click();
  await expect(page.getByText('Street coverage, from GPS')).toBeVisible(); await expect(page.getByText('House visits, recorded by hand')).toBeVisible(); const km = page.locator('.stat').filter({ hasText: 'Travelled' }).locator('b'), all = parseFloat((await km.textContent())!);
  await page.locator('.chips button').filter({ hasText: 'Car' }).click(); await expect.poll(async () => parseFloat((await km.textContent())!)).toBeLessThan(all); clean();
});

test('plans tomorrow, assigns it and logs who did', async ({ page }) => {
  const clean = await open(page, 'plan'); await page.getByRole('tab', { name: 'Tomorrow' }).click(); await button(page, 'Suggest tomorrow’s work').click(); await button(page, /^Assign all/).click(); await expect(page.getByText('Everyone already has work for tomorrow').or(page.getByText('Already assigned')).first()).toBeVisible();
  await page.locator('.rail').getByText('Team').click(); await page.getByRole('tab', { name: 'Activity' }).click(); await button(page, 'Check history').click(); await expect(page.getByText(/intact/i).first()).toBeVisible(); await expect(page.locator('.panel .list li').first()).toContainText('State control room'); clean();
});

test('checks an imported boundary, then saves, publishes and remembers it', async ({ page }) => {
  const clean = await open(page), wkt = (s: string) => page.locator('#paste').fill(s); await page.getByRole('tab', { name: 'Boundaries' }).click();
  await wkt('POLYGON((77.72 14.41,77.73 14.42,77.73 14.41,77.72 14.42,77.72 14.41))'); await button(page, 'Import pasted text').click(); await expect(button(page, 'Save draft')).toBeDisabled(); await button(page, 'Discard').click();
  await wkt('POLYGON((77.72 14.41,77.73 14.41,77.73 14.42,77.72 14.42,77.72 14.41))'); await button(page, 'Import pasted text').click(); await page.getByLabel('Name', { exact: true }).fill('Market zone'); await button(page, 'Save draft').click(); await button(page, 'Publish Market zone').click();
  const row = page.locator('.list li').filter({ hasText: 'Market zone' }); await expect(row).toContainText('Published'); await page.reload(); await ready(page); await page.getByRole('tab', { name: 'Boundaries' }).click(); await expect(row).toContainText('Published'); clean();
});

test('moves turnout and vote share in a scenario and resets', async ({ page }) => {
  const clean = await open(page, 'elections'); await expect(page.getByText('Invented figures with fictional parties')).toBeVisible(); await page.getByRole('tab', { name: 'What if' }).click();
  const share = page.locator('.shares b').first(), before = await share.textContent(); await page.locator('.slider input').first().fill('8'); await expect(share).not.toHaveText(before!); await button(page, 'Reset').click(); await expect(share).toHaveText(before!); clean();
});

test('shows every seat of both states and hides them from other roles', async ({ page }) => {
  const clean = await open(page, 'command'); await expect(page.locator('.stat').filter({ hasText: 'Seats running' })).toContainText('/ 175'); await page.getByRole('tab', { name: 'Telangana' }).click(); await expect(page.locator('.stat').filter({ hasText: 'Seats running' })).toContainText('/ 119');
  await as(page, 'u-mgr'); await expect(page.locator('.rail').getByText('State', { exact: true })).toHaveCount(0); await page.goto('/#command'); await expect(crumbs(page)).toHaveText('160 Dharmavaram'); clean();
});

test('keeps the map when the language changes', async ({ page }) => {
  const clean = await open(page); await button(page, 'తెలుగు').click(); await expect(crumbs(page)).toHaveText('160 ధర్మవరం'); await expect(page.locator('html')).toHaveAttribute('lang', 'te'); await expect(page.locator('.map canvas')).toBeVisible(); await mapIsDrawn(page); clean();
});

test('rides along with a campaign and shows its speed and distance', async ({ page }) => {
  const clean = await open(page, 'replay'); await page.locator('.list button').filter({ hasText: 'Auto' }).first().click(); await expect(page.locator('.hud')).toContainText('km travelled'); await expect(page.locator('.app')).toHaveClass(/riding/); await button(page, 'Pause').click();
  const off = await page.evaluate(() => { const e = (window as any).__map, id = e.scene.lead, p = e.pose(id), c = e.map.getCenter(); return { m: Math.hypot((p.at[0] - c.lng) * 107800, (p.at[1] - c.lat) * 110574), zoom: e.map.getZoom() }; }); expect(off.m).toBeLessThan(60); expect(off.zoom).toBeGreaterThan(18);
  await button(page, 'Leave ride').click(); await expect(page.locator('.hud')).toHaveCount(0); await expect(page.locator('.panel')).toBeVisible(); clean();
});

test('changes the time of day and remembers it', async ({ page }) => {
  const clean = await open(page); await button(page, 'Time of day').click(); await button(page, 'Day').click(); await expect(page.locator('html')).toHaveAttribute('data-light', 'day'); await button(page, 'Hide panel').click(); await expect(page.locator('.panel')).toBeHidden(); await button(page, 'Show panel').click(); await expect(page.locator('.panel')).toBeVisible();
  await page.reload(); await ready(page); await expect(page.locator('html')).toHaveAttribute('data-light', 'day'); expect(await page.evaluate(() => (window as any).__map.scene.n)).toBeGreaterThanOrEqual(0); clean();
});
