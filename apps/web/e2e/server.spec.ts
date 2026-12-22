import { expect, test, type Page } from '@playwright/test';
import { button, ready } from './helpers.ts';
const signIn = async (page: Page, who: string, hash: string) => { await page.goto(`/#${hash}`); await page.getByLabel('Email').fill(`${who}@dharmavaram.example`); await page.getByLabel('Password').fill('browser-tests'); await button(page, 'Sign in').click(); await ready(page); };

test('a visit recorded offline on one phone reaches the manager', async ({ browser }) => {
  const phone = await (await browser.newContext()).newPage(), desk = await (await browser.newContext()).newPage(); await signIn(phone, 'eswari', 'field'); await phone.evaluate(() => navigator.serviceWorker.ready); await phone.reload(); await ready(phone);
  await phone.context().setOffline(true); await phone.reload(); await ready(phone); await expect(phone.getByRole('heading', { name: 'Hello, Eswari' })).toBeVisible();
  await phone.evaluate(() => { const g = (window as any).__map.geo, s = g.houses.findIndex((h: number, e: number) => h > 3 && g.net.booth[e] === 71); (window as any).__map.onPick({ lngLat: g.net.line[s][0], house: `${s}:1`, street: s }); });
  await phone.locator('.outs .revisit').click(); await expect(phone.locator('.sync')).toContainText('1 change'); await phone.context().setOffline(false); await expect(phone.locator('.sync')).toContainText('Everything is saved and sent');
  await signIn(desk, 'manager', 'team'); await desk.getByRole('tab', { name: 'Activity' }).click(); await expect(desk.locator('.panel .list li').first()).toContainText('Eswari'); await button(desk, 'Check history').click(); await expect(desk.getByText(/intact/i).first()).toBeVisible();
});

test('a wrong password is explained', async ({ page }) => { await page.goto('/'); await page.getByLabel('Password').fill('nope'); await button(page, 'Sign in').click(); await expect(page.getByRole('alert')).toHaveText('Email or password is wrong'); });
