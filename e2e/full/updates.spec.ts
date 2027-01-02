import { expect, test, type Page } from '@playwright/test';
import { addItem, skipSetup } from '../steps';
import { explainFailure, openSite } from './site';

test.afterEach(({ page }, info) => explainFailure(page, info));

const BUILD = 'dist';

async function openWithData(page: Page, site: Awaited<ReturnType<typeof openSite>>, screen = 'settings'): Promise<void> {
  await page.goto(site.address);
  await skipSetup(page);
  await addItem(page, 'Hat', '20');
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  await page.evaluate((name) => { location.hash = `#/${name}`; }, screen);
  // Opening it again clears Undo, which an update would wait for.
  await site.waitForLook(() => page.reload());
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
    await openWithData(page, site, '');
    await page.getByRole('checkbox', { name: 'Hat is done' }).click();
    site.release(BUILD);
    await askBrowser(page);
    const said = page.getByText('You can still undo your last change');
    await expect(said).toBeVisible();
    // Long enough for it to have switched by itself. Instead, it asks.
    const popUp = page.getByRole('alertdialog', { name: 'Update ready' });
    await expect(popUp).toBeVisible({ timeout: 15_000 });
    expect(await isWaiting(page)).toBe(true);
    await popUp.getByRole('button', { name: 'Later' }).click();
    await expect(said).toBeVisible();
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

test('an update held by an unsaved item asks, then saves it and updates', async ({ page }) => {
  test.setTimeout(60_000);
  const site = await openSite(BUILD);
  try {
    await openWithData(page, site, '');
    await page.getByRole('button', { name: /^Hat/ }).click();
    await page.getByLabel('Title', { exact: true }).fill('Hatter');
    site.release(BUILD);
    await askBrowser(page);
    await expect(page.getByText('Save your item to finish.')).toBeVisible();
    const save = page.getByRole('alertdialog', { name: 'Update ready' }).getByRole('button', { name: 'Save and update' });
    await expect(save).toBeVisible({ timeout: 15_000 });
    const opened = page.waitForEvent('load');
    await save.click();
    await opened;
    await expect(page.getByLabel('Title', { exact: true })).toHaveValue('Hatter');
    await expect(page.getByText(/^Saved /)).toBeVisible();
    expect(await isWaiting(page)).toBe(false);
  } finally {
    site.close();
  }
});

test('a new copy updates by itself before anyone sets it up, and shows its version', async ({ page }) => {
  test.setTimeout(90_000);
  const site = await openSite(BUILD);
  try {
    await page.goto(site.address);
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
    await site.waitForLook(() => page.reload());
    for (const screen of ['', 'look']) {
      await page.evaluate((name) => { location.hash = `#/${name}`; }, screen);
      await expect(page.getByRole('button', { name: /^Version \d/ })).toBeVisible();
      const opened = page.waitForEvent('load', { timeout: 30_000 });
      site.release(BUILD);
      await askBrowser(page);
      await opened;
      await expect.poll(() => isWaiting(page).catch(() => true)).toBe(false);
      await expect(page.getByRole('heading', { name: screen === '' ? 'Welcome to Muz Core' : 'Look at someone’s data' })).toBeVisible();
    }
  } finally {
    site.close();
  }
});

test('a screen left open doesn’t hold an update, and one that holds work does', async ({ page }) => {
  test.setTimeout(60_000);
  const site = await openSite(BUILD);
  try {
    await openWithData(page, site, 'backup');
    site.release(BUILD);
    await askBrowser(page);
    await expect(page.getByText('Finish or leave this screen to update.')).toBeVisible();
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
    await openWithData(page, site);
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
    await openWithData(page, site);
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

test('a new version arrives by itself though there was no connection when the app was come back to', async ({ page }) => {
  test.setTimeout(60_000);
  const site = await openSite(BUILD);
  try {
    await openWithData(page, site, '');
    site.release(BUILD);
    site.goDown();
    await site.waitForLook(() => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))));
    // The browser looks once by itself a moment after a page opens, and that mustn't be what finds it.
    await page.waitForTimeout(3_000);
    const opened = page.waitForEvent('load', { timeout: 30_000 });
    site.comeBackUp();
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
    await openWithData(page, site);
    site.publishNumberOnly('99.0.0');
    for (const isHeldAfter of [true, false]) {
      // After opening afresh it says nothing by itself for 10 minutes, but it answers when asked.
      await check(page);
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
