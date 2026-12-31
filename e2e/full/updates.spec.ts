import { expect, test, type Page } from '@playwright/test';
import { addItem, skipSetup } from '../steps';
import { openSite } from './site';

const BUILD = 'dist';

async function openWithData(page: Page, address: string, screen = 'settings'): Promise<void> {
  await page.goto(address);
  await skipSetup(page);
  await addItem(page, 'Hat', '20');
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  await page.evaluate((name) => { location.hash = `#/${name}`; }, screen);
  // Opening it again clears Undo, which an update would wait for.
  await page.reload();
}
const askBrowser = (page: Page) => page.evaluate(async () => { await (await navigator.serviceWorker.getRegistration())?.update(); });
const isWaiting = (page: Page) => page.evaluate(async () => Boolean((await navigator.serviceWorker.getRegistration())?.waiting));
async function check(page: Page): Promise<void> {
  await page.getByRole('button', { name: /^Version .*Check for a new version$/ }).click();
  await page.getByRole('button', { name: 'Check for a new version', exact: true }).click();
}
async function expectHat(page: Page): Promise<void> {
  // A new version may open the page once more just now, which cuts off whatever was being asked of it.
  await expect(async () => {
    await page.evaluate(() => { location.hash = '#/'; });
    await expect(page.getByRole('button', { name: /^Hat/ })).toBeVisible();
  }).toPass({ timeout: 15_000 });
}

test('an update waits while a change can be undone, says so, and goes ahead when told', async ({ page }) => {
  test.setTimeout(60_000);
  const site = await openSite(BUILD);
  try {
    await openWithData(page, site.address, '');
    await page.getByRole('checkbox', { name: 'Hat is done' }).click();
    site.release(BUILD);
    await askBrowser(page);
    await expect(page.getByText('Waiting because you can still undo a change.')).toBeVisible();
    // Long enough for it to have switched by itself.
    await page.waitForTimeout(12_000);
    expect(await isWaiting(page)).toBe(true);
    await page.getByRole('button', { name: 'Update now' }).click();
    // The light isn't green, so a backup is offered first.
    const dialog = page.getByRole('alertdialog');
    await expect(dialog.getByRole('button', { name: 'Back up first' })).toBeVisible();
    const opened = page.waitForEvent('load');
    await dialog.getByRole('button', { name: 'Update now' }).click();
    await opened;
    await expect(page.getByRole('checkbox', { name: 'Hat is done' })).toBeChecked();
    expect(await isWaiting(page)).toBe(false);
  } finally {
    site.close();
  }
});

test('a screen left open doesn’t hold an update, and one that holds work does', async ({ page }) => {
  test.setTimeout(60_000);
  const site = await openSite(BUILD);
  try {
    await openWithData(page, site.address, 'backup');
    site.release(BUILD);
    await askBrowser(page);
    await expect(page.getByText(/Waiting because the open screen/)).toBeVisible();
    const opened = page.waitForEvent('load', { timeout: 25_000 });
    await page.evaluate(() => { location.hash = '#/settings'; });
    await opened;
    await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
    expect(await isWaiting(page)).toBe(false);
  } finally {
    site.close();
  }
});

test('an update that never takes over is tried again by opening the app afresh', async ({ page }) => {
  // Until the page opens again, the new version hears nothing, as on an iPhone that has been asleep.
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('muz-core:reopened-at')) ServiceWorker.prototype.postMessage = () => undefined;
  });
  const site = await openSite(BUILD);
  try {
    await openWithData(page, site.address);
    site.release(BUILD);
    const opened = page.waitForEvent('load', { timeout: 25_000 });
    await check(page);
    await opened;
    await expect(async () => expect(await isWaiting(page)).toBe(false)).toPass({ timeout: 15_000 });
    await expectHat(page);
  } finally {
    site.close();
  }
});

test('a download that stalls while saving is dropped, so the next version can arrive', async ({ page }) => {
  test.setTimeout(60_000);
  const site = await openSite(BUILD);
  try {
    await openWithData(page, site.address);
    site.releaseStuck();
    await check(page);
    await expect(page.getByText(/Getting the new version/)).toBeVisible();
    const opened = page.waitForEvent('load', { timeout: 45_000 });
    // A newer version comes out while the older one is still stuck.
    site.release(BUILD);
    await page.getByRole('button', { name: 'Close' }).click();
    await opened;
    await expectHat(page);
  } finally {
    site.close();
  }
});

test('a new version that the browser never brings is loaded from the start, and saved data stays', async ({ page }) => {
  test.setTimeout(60_000);
  const site = await openSite(BUILD);
  const isHeld = () => page.evaluate(() => navigator.serviceWorker.controller !== null);
  try {
    await openWithData(page, site.address);
    site.publishNumberOnly('99.0.0');
    await check(page);
    for (const isHeldAfter of [true, false]) {
      const ready = page.getByRole('button', { name: /A new version is ready$/ });
      await expect(ready).toBeVisible({ timeout: 15_000 });
      const dialog = page.getByRole('alertdialog');
      if (!(await dialog.isVisible())) await ready.click();
      const opened = page.waitForEvent('load');
      await dialog.getByRole('button', { name: 'Update now' }).click();
      await opened;
      // The first time it only opens afresh. That changed nothing, so then it lets go of the version it holds.
      expect(await isHeld()).toBe(isHeldAfter);
    }
    await expectHat(page);
  } finally {
    site.close();
  }
});
