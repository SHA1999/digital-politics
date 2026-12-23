import { expect, type Page } from '@playwright/test';
/** Opens the app and fails the test on any uncaught error. */
export async function open(page: Page, hash = 'map') {
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message)); await page.goto(`/#${hash}`); await ready(page); return () => expect(errors).toEqual([]);
}
export const ready = async (page: Page) => { await expect(page.locator('.panel .stack').first()).toBeVisible({ timeout: 60_000 }); };
export const crumbs = (page: Page) => page.locator('.crumbs [aria-current]');
/** What the map is limited to, and where it is looking. */
export const view = (page: Page) => page.evaluate(() => { const e = (window as any).__map, m = e.map, c = m.getCenter(); return { villages: e.area ? [...e.area] : null, pitch: m.getPitch(), zoom: m.getZoom(), at: [c.lng, c.lat] as [number, number], bounds: m.getMaxBounds().toArray().flat() as number[], ground: m.getLayoutProperty('sat', 'visibility') !== 'visible' }; });
export const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' });
export const as = (page: Page, id: string) => page.locator('.who').selectOption(id);
/** Share of map pixels that are not one flat colour, read from a screenshot of the canvas area. */
export const mapIsDrawn = async (page: Page) => { await expect(async () => { const n = (await page.locator('.map').screenshot({ type: 'jpeg', quality: 60 })).length; expect(n).toBeGreaterThan(25_000); }).toPass({ timeout: 25_000 }); };
