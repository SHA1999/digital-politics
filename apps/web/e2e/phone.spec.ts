import { expect, test } from '@playwright/test';
import { as, button, mapIsDrawn, open, ready } from './helpers.ts';

test('fits a phone in every module', async ({ page }) => {
  const clean = await open(page); await mapIsDrawn(page);
  for (const v of ['map', 'replay', 'team', 'plan', 'elections', 'command', 'field']) { await page.evaluate(h => { location.hash = h; }, v); await expect(page.locator(`.app.v-${v}`)).toBeVisible(); expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), v).toBeLessThanOrEqual(0); expect(await page.locator('.body').evaluate(e => e.scrollWidth - e.clientWidth), v).toBeLessThanOrEqual(0); }
  // The tab in use is always scrolled into view, and the map keeps a useful height above the panel.
  const r = (await page.locator('.rail [aria-current]').boundingBox())!; expect(r.x).toBeGreaterThanOrEqual(0); expect(r.x + r.width).toBeLessThanOrEqual(413); expect((await page.locator('.map').boundingBox())!.height).toBeGreaterThan(240); clean();
});

test('records a walk and a visit offline, survives a restart, then sends', async ({ page }) => {
  const clean = await open(page, 'field'); await as(page, 'u-f05'); await button(page, 'Work offline').click(); await button(page, 'Practice walk').click(); await expect.poll(async () => +(await page.locator('.stat').filter({ hasText: 'GPS points' }).locator('b').textContent())!).toBeGreaterThan(12); await button(page, 'Stop and save').click(); await expect(page.locator('.sync')).toContainText('1 change');
  await page.evaluate(() => { const g = (window as any).__map.geo, s = g.houses.findIndex((h: number, e: number) => h > 3 && g.net.booth[e] === 71); (window as any).__map.onPick({ lngLat: g.net.line[s][0], house: `${s}:0`, street: s }); });
  await page.locator('.outs .met').click(); await expect(page.locator('.sync')).toContainText('2 changes');
  await page.reload(); await ready(page); await expect(page.locator('.sync')).toContainText('Everything is saved and sent', { timeout: 15_000 }); clean();
});

test('opens with no network once installed', async ({ page, context }) => {
  await open(page); await page.evaluate(() => navigator.serviceWorker.ready); await expect.poll(() => page.evaluate(async () => (await Promise.all((await caches.keys()).map(async k => (await (await caches.open(k)).keys()).length))).reduce((a, b) => a + b, 0))).toBeGreaterThan(12);
  await page.reload(); await ready(page); await context.setOffline(true); await page.reload(); await ready(page); await expect(page.locator('.net')).toHaveClass(/off/); await expect(page.locator('.map canvas')).toBeVisible();
});
