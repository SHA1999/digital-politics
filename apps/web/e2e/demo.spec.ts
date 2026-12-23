import { expect, test } from '@playwright/test';
import { as, button, crumbs, mapIsDrawn, open, ready, view } from './helpers.ts';

test('drills from the constituency down to one house', async ({ page }) => {
  const clean = await open(page); await mapIsDrawn(page); await expect(crumbs(page)).toHaveText('160 Dharmavaram');
  const row = (s: string | RegExp) => page.locator('.panel .entry').filter({ hasText: s }).first();
  await row('Dharmavaram').click(); await expect(crumbs(page)).toHaveText('Dharmavaram'); await row('Dharmavaram (M)').click(); await expect(page.getByRole('heading', { name: '40 wards' })).toBeVisible();
  await row('Ward 1').click(); await expect(crumbs(page)).toHaveText('Ward 1'); await row('Booth').click(); await expect(crumbs(page)).toHaveText(/^Booth \d+$/);
  await row(/[1-9]\d* buildings/).click(); await page.locator('.houses button').first().click(); await expect(crumbs(page)).toHaveText('House 1'); await expect(page.locator('.crumbs li')).toHaveCount(8);
  await button(page, 'Next house').click(); await expect(crumbs(page)).toHaveText('House 2'); await expect(page.locator('.pin-home.on')).toHaveText('2'); await page.locator('.up').click(); await expect(crumbs(page)).toHaveText(/Street|Road/); clean();
});

test('replays a day and keeps streets apart from visits', async ({ page }) => {
  const clean = await open(page, 'replay'); const clock = page.locator('.time output'), t0 = await clock.textContent(); await button(page, 'Play').click(); await expect(clock).not.toHaveText(t0!); await button(page, 'Pause').click();
  await expect(page.getByRole('heading', { name: 'From GPS' })).toBeVisible(); await expect(page.getByText('Passing a house never counts as a visit')).toBeVisible(); const km = page.locator('.facts div').filter({ hasText: 'Distance travelled' }).locator('dd'), all = parseFloat((await km.textContent())!);
  await page.locator('.modes button').filter({ hasText: 'Car' }).click(); await expect.poll(async () => parseFloat((await km.textContent())!)).toBeLessThan(all);
  await button(page, 'Gaps').click(); await expect(page.locator('.legend')).toContainText('Missed'); await button(page, 'Tomorrow').click(); await expect(button(page, 'Suggest tomorrow’s work')).toBeVisible(); clean();
});

test('plans tomorrow, assigns it and logs who did', async ({ page }) => {
  const clean = await open(page, 'plan'); await page.getByRole('tab', { name: 'Tomorrow' }).click(); await button(page, 'Suggest tomorrow’s work').click(); await button(page, /^Assign all/).click(); await expect(page.getByText('Everyone already has work for tomorrow').or(page.getByText('Already assigned')).first()).toBeVisible();
  await page.locator('.rail').getByText('Areas & teams').click(); await page.getByRole('tab', { name: 'Activity' }).click(); await button(page, 'Check history').click(); await expect(page.getByText(/intact/i).first()).toBeVisible(); await expect(page.locator('.panel .list li').first()).toContainText('Master admin'); clean();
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
  const clean = await open(page, 'command'); await expect(page.locator('.headline')).toContainText('of 294 seats running'); await page.getByRole('tab', { name: 'Telangana' }).click(); await expect(page.locator('.headline')).toContainText('of 119 seats running');
  await as(page, 'u-mgr'); await expect(page.locator('.rail').getByText('State', { exact: true })).toHaveCount(0); await page.goto('/#command'); await expect(crumbs(page)).toHaveText('160 Dharmavaram'); clean();
});

test('keeps the map when the language changes', async ({ page }) => {
  const clean = await open(page); await button(page, 'తెలుగు').click(); await expect(crumbs(page)).toHaveText('160 ధర్మవరం'); await expect(page.locator('html')).toHaveAttribute('lang', 'te'); await expect(page.locator('.map canvas')).toBeVisible(); await mapIsDrawn(page); clean();
});

test('rides along with a campaign and shows its speed and distance', async ({ page }) => {
  const clean = await open(page, 'replay'); await page.locator('.entry').filter({ hasText: 'Auto' }).first().click(); await expect(page.locator('.hud')).toContainText('km travelled'); await expect(page.locator('.app')).toHaveClass(/riding/); await button(page, 'Pause').click();
  const off = await page.evaluate(() => { const e = (window as any).__map, p = e.pose(e.lead), c = e.map.getCenter(); return { m: Math.hypot((p.at[0] - c.lng) * 107800, (p.at[1] - c.lat) * 110574), zoom: e.map.getZoom() }; }); expect(off.m).toBeLessThan(60); expect(off.zoom).toBeGreaterThan(16.5);
  await button(page, 'Leave ride').click(); await expect(page.locator('.hud')).toHaveCount(0); await expect(page.locator('.panel')).toBeVisible(); clean();
});

test('switches to night colours, satellite and 3D, and comes back to the flat map', async ({ page }) => {
  const clean = await open(page), at = await view(page); expect(at.pitch).toBe(0); expect(at.ground).toBe(true); expect(await page.evaluate(() => (window as any).__map.scene)).toBeNull();
  await button(page, 'Night colours').click(); await page.reload(); await ready(page); await expect(page.locator('html')).toHaveAttribute('data-light', 'night'); await mapIsDrawn(page);
  await button(page, 'Satellite').click(); await expect.poll(async () => (await view(page)).ground).toBe(false); await button(page, 'Map').last().click();
  await button(page, '3D').click(); await expect.poll(async () => (await view(page)).pitch).toBeGreaterThan(40); await button(page, '3D').click(); await expect.poll(async () => (await view(page)).pitch).toBe(0); clean();
});

test('a master admin starts on the whole state and walks into the constituency', async ({ page }) => {
  const clean = await open(page, ''); await expect(crumbs(page)).toHaveText('Andhra Pradesh and Telangana'); await expect.poll(() => page.evaluate(() => new Set((window as any).__map.map.queryRenderedFeatures({ layers: ['seat'] }).map((f: any) => f.id)).size), { timeout: 40_000 }).toBeGreaterThan(285); const v = await view(page); expect(v.zoom).toBeLessThan(7); expect(v.villages).toBeNull(); await expect(page.locator('.pin-ring').first()).toBeVisible(); expect(await page.locator('.pin-ring').count()).toBeGreaterThan(5);
  await page.locator('.pin-ring').filter({ hasText: '160' }).click(); await expect(crumbs(page)).toHaveText('160 Dharmavaram'); await expect.poll(async () => (await view(page)).zoom).toBeGreaterThan(8.5); await button(page, 'State map').click(); await expect(page.locator('.app')).toHaveClass(/v-command/); clean();
});

test('a field worker sees only the area an admin gives them', async ({ page }) => {
  const clean = await open(page, 'team'); await page.getByRole('tab', { name: 'One village' }).click(); await page.getByLabel(/^Mandal/).selectOption({ label: 'Mudigubba' });
  const row = page.locator('.panel .entry').first(), village = (await row.locator('.name').evaluate(e => e.firstChild!.textContent))!; await row.click(); await page.getByLabel('Give this area to').selectOption('u-f05'); await button(page, `Assign ${village}`).click(); await expect(button(page, 'Already their area')).toBeDisabled();
  await as(page, 'u-f05'); await expect(crumbs(page)).toHaveText(village); await expect(page.locator('.headline h2')).toHaveText(village); await expect(page.locator('.rail button')).toHaveCount(3);
  await expect.poll(async () => (await view(page)).villages?.length).toBe(1); const v = await view(page), box = await page.evaluate(i => (window as any).__map.geo.B.villages[i].bbox as number[], v.villages![0]); expect(v.at[0]).toBeGreaterThan(box[0]); expect(v.at[0]).toBeLessThan(box[2]); expect(v.at[1]).toBeGreaterThan(box[1]); expect(v.at[1]).toBeLessThan(box[3]); expect(v.bounds[2] - v.bounds[0]).toBeLessThan(0.6);
  // A click elsewhere, a search and a typed address all stop at the edge.
  await page.evaluate(() => (window as any).__map.onPick({ lngLat: [77.72, 14.413] })); await expect(crumbs(page)).toHaveText(village); await page.locator('.rail').getByText('Map', { exact: true }).click(); await page.locator('#find').fill('Tadimarri'); await expect(page.getByText('No village matches')).toBeVisible();
  await page.goto('/#command'); await expect(crumbs(page)).toHaveText(village); await page.reload(); await ready(page); await expect(crumbs(page)).toHaveText(village); clean();
});
