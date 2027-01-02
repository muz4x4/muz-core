import { expect, test, type Browser, type BrowserContextOptions, type Page, type Route } from '@playwright/test';
import { createPretendGoogle, type PretendGoogle } from '../src/core/drive/pretendGoogle';
import { connect, goThroughGoogle, LOCKED_APP, moreOptions, pretend } from './googleSteps';
import { addItem, backToList, choosePassphrase, PASSPHRASE, skipSetup } from './steps';

/** Two devices and a pretend Google, so this is no proof of the real one. */
test.use({ baseURL: LOCKED_APP, serviceWorkers: 'block' });

const sign = (page: Page) => page.getByRole('button', { name: /^Syncing: / });
const openSync = (page: Page) => page.evaluate(() => { location.hash = '#/sync'; });
const turnOn = (page: Page) => page.getByRole('button', { name: 'Turn on syncing' }).click();
const syncNow = async (page: Page) => {
  await openSync(page);
  await page.getByRole('button', { name: 'Sync now' }).click();
  await expect(page.getByRole('button', { name: 'Sync now' })).toBeEnabled();
};
const isSynced = (page: Page) => expect(sign(page)).toHaveAccessibleName('Syncing: synced');
const isAlone = (page: Page) => expect(sign(page)).toHaveAccessibleName('Syncing: no other device yet');
const isOff = (page: Page) => expect(sign(page)).toHaveAccessibleName('Syncing: off');

const GOOGLE = 'https://www.googleapis.com/**';
/** `setOffline` leaves a pretend Google within reach. */
const cutOff = (route: Route) => route.abort();
const openHat = async (page: Page) => {
  await page.evaluate(() => { location.hash = '#/'; });
  await page.getByRole('button', { name: /^Hat/ }).first().click();
};
/** The app goes back by itself, a moment after the item has closed. Whatever a test opened before that would close again. */
const hasLeftItem = (page: Page) => expect.poll(() => page.evaluate(() => location.hash)).not.toContain('item');
const save = async (page: Page) => {
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  // Beside the list the item stays open, and leaving it before it has saved brings up a question.
  await expect(page.getByText('Not saved yet.')).toHaveCount(0);
  const isBeside = await page.evaluate(() => matchMedia('(min-width: 744px) and (min-height: 500px)').matches);
  if (!isBeside) await hasLeftItem(page);
};

/** Two that sync, of which the second looks every 3 seconds. */
async function pair(page: Page, browser: Browser, use: object, google: PretendGoogle): Promise<Page> {
  await pretend(page, google);
  await connect(page);
  await openSync(page);
  await turnOn(page);
  await isAlone(page);
  const other = await another(browser, use, google);
  await turnOn(other);
  await other.getByLabel(/^The passphrase .* uses$/).fill(PASSPHRASE);
  await other.getByRole('button', { name: 'Unlock and sync' }).click();
  await isSynced(other);
  await moreOptions(other);
  await other.getByRole('button', { name: /^Every 3 seconds/ }).click();
  return other;
}

/** A second device, signed in, with a passphrase of its own. */
async function another(browser: Browser, use: object, google: PretendGoogle): Promise<Page> {
  const page = await (await browser.newContext({ ...use as BrowserContextOptions, serviceWorkers: 'block', baseURL: LOCKED_APP })).newPage();
  await pretend(page, google);
  await page.goto('./');
  await skipSetup(page);
  await openSync(page);
  await page.getByRole('button', { name: 'Set up Google Drive' }).click();
  await choosePassphrase(page, 'words from another device');
  await goThroughGoogle(page, page.getByRole('button', { name: 'Connect Google Drive' }));
  return page;
}

test('two devices stay the same, and ask when they don’t agree on an amount', async ({ page, browser }, { project }) => {
  const google = createPretendGoogle();
  await pretend(page, google);
  await connect(page);
  // Connecting Google Drive turns nothing on, and the app says so.
  await isOff(page);
  await page.evaluate(() => { location.hash = '#/'; });
  await expect(page.getByText('Syncing is off on this device')).toBeVisible();
  await page.getByRole('button', { name: 'Not now' }).click();
  await expect(page.getByText('Syncing is off on this device')).toHaveCount(0);
  await openSync(page);
  await turnOn(page);
  await isAlone(page);

  const other = await another(browser, project.use, google);
  await turnOn(other);
  const box = other.getByLabel(/^The passphrase .* uses$/);
  await box.fill('not the right words');
  await other.getByRole('button', { name: 'Unlock and sync' }).click();
  await expect(other.getByText(/doesn’t open/)).toBeVisible();
  await box.fill(PASSPHRASE);
  await other.getByRole('button', { name: 'Unlock and sync' }).click();
  await isSynced(other);
  await backToList(other);
  await expect(other.getByRole('button', { name: /^Hat/ })).toBeVisible();

  // Both change the same amount, and neither has seen the other's.
  await other.route(GOOGLE, cutOff);
  for (const [device, amount] of [[page, '25'], [other, '30']] as const) {
    await device.evaluate(() => { location.hash = '#/'; });
    await device.getByRole('button', { name: /^Hat/ }).click();
    await device.getByLabel('Amount').fill(amount);
    await save(device);
  }
  await syncNow(page);
  await isSynced(page);
  await other.unroute(GOOGLE, cutOff);
  await syncNow(other);
  await expect(sign(other)).toHaveAccessibleName('Syncing: 1 question');
  await expect(other.getByText('Amount: which is right?')).toBeVisible();
  await other.getByRole('button', { name: /^25\.00/ }).click();
  await isSynced(other);
  await syncNow(other);
  await syncNow(page);
  await isSynced(page);
  for (const device of [page, other]) {
    await device.evaluate(() => { location.hash = '#/'; });
    await expect(device.getByRole('button', { name: /^Hat.*25\.00/ })).toBeVisible();
  }
  await other.context().close();
});

test('asks before it joins two lists, and can be turned off and left', async ({ page, browser }, { project }) => {
  const google = createPretendGoogle();
  await pretend(page, google);
  await connect(page);
  await openSync(page);
  await turnOn(page);
  await isAlone(page);
  const other = await another(browser, project.use, google);
  await other.evaluate(() => { location.hash = '#/'; });
  await addItem(other, 'Scarf', '5');
  await openSync(other);
  await turnOn(other);
  await other.getByLabel(/^The passphrase .* uses$/).fill(PASSPHRASE);
  await other.getByRole('button', { name: 'Unlock and sync' }).click();
  await expect(other.getByText('This device has 1 item. Your other devices have 1 item.')).toBeVisible();
  await other.getByRole('button', { name: 'Put both together' }).click();
  await isSynced(other);
  await syncNow(page);
  await page.evaluate(() => { location.hash = '#/'; });
  await expect(page.getByRole('button', { name: /^Scarf/ })).toBeVisible();

  await openSync(other);
  await moreOptions(other);
  await other.getByRole('button', { name: /^Every 3 seconds/ }).click();
  await expect(other.getByText(/uses a lot of data and battery/)).toBeVisible();
  await other.getByRole('button', { name: /^Turn syncing off/ }).click();
  await other.getByRole('button', { name: 'Turn off', exact: true }).click();
  await isOff(other);
  await other.getByRole('button', { name: 'Turn syncing on again' }).click();
  await isSynced(other);

  await other.evaluate(() => { location.hash = '#/backup'; });
  await moreOptions(other);
  await other.getByRole('button', { name: /^Disconnect Google Drive/ }).click();
  await other.getByRole('checkbox').check();
  await other.getByRole('button', { name: 'Disconnect', exact: true }).click();
  await expect(sign(other)).toHaveCount(0);
  await expect.poll(() => google.in('muz-core', 'sync').length).toBe(2);
  await other.context().close();
});

test('loses nothing typed while another device changes or deletes the same item', async ({ page, browser }, { project }) => {
  const other = await pair(page, browser, project.use, createPretendGoogle());
  await openHat(other);
  await other.getByLabel('Amount').fill('30');
  await openHat(page);
  await page.getByLabel('Amount').fill('25');
  await save(page);
  await syncNow(page);
  const question = other.getByRole('alertdialog', { name: 'This changed while you were typing' });
  // It asks only once the other change is here.
  await other.waitForTimeout(5000);
  await other.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(question).toContainText('Amount: 30');
  await question.getByRole('button', { name: /^Use the other/ }).click();
  await expect(other.getByLabel('Amount')).toHaveValue('25.00');

  await other.getByLabel('Title', { exact: true }).fill('Hat, blue');
  await openHat(page);
  await page.getByRole('button', { name: 'Delete item' }).click();
  await expect(page.getByRole('alertdialog')).toContainText('from all your devices');
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByLabel('Amount')).toHaveCount(0);
  await hasLeftItem(page);
  await syncNow(page);
  await expect(other.getByText('This item was deleted on another device.')).toBeVisible({ timeout: 15_000 });
  await expect(other.getByLabel('Amount')).toHaveValue('25.00');
  // Put back as it was, it's still there to be brought back.
  await other.getByLabel('Title', { exact: true }).fill('Hat');
  await expect(other.getByText('This item was deleted on another device.')).toBeVisible();
  await other.getByLabel('Title', { exact: true }).fill('Hat, blue');
  await save(other);
  await expect(other.getByRole('button', { name: /^Hat, blue.*25\.00/ })).toBeVisible();
  await other.context().close();
});

test('keeps syncing when Disconnect fails, and a question needs no Google', async ({ page, browser }, { project }) => {
  const other = await pair(page, browser, project.use, createPretendGoogle());
  await other.route(GOOGLE, cutOff);
  for (const [device, amount] of [[page, '25'], [other, '30']] as const) {
    await openHat(device);
    await device.getByLabel('Amount').fill(amount);
    await save(device);
  }
  await syncNow(page);
  await other.evaluate(() => { location.hash = '#/backup'; });
  await moreOptions(other);
  await other.getByRole('button', { name: /^Disconnect Google Drive/ }).click();
  await other.getByRole('checkbox').check();
  await expect(other.getByText('Open the app on your other devices first.')).toBeVisible();
  await other.getByRole('button', { name: 'Disconnect', exact: true }).click();
  await expect(other.getByText(/Nothing was disconnected/)).toBeVisible();
  await other.getByRole('button', { name: 'Cancel' }).click();
  await expect(sign(other)).toHaveCount(1);

  await other.unroute(GOOGLE, cutOff);
  await expect(sign(other)).toHaveAccessibleName('Syncing: 1 question', { timeout: 20_000 });
  await other.route(GOOGLE, cutOff);
  // The pass has run out, and there is no connection to get another.
  await other.evaluate(() => new Promise<void>((done) => {
    const open = indexedDB.open('muz-core');
    open.onsuccess = () => {
      const change = open.result.transaction('settings', 'readwrite');
      const settings = change.objectStore('settings');
      const kept = settings.get('googleSession');
      kept.onsuccess = () => settings.put({ ...kept.result, token: '' }, 'googleSession');
      change.oncomplete = () => { open.result.close(); done(); };
    };
  }));
  await openSync(other);
  await other.reload();
  await other.getByRole('button', { name: /^25\.00/ }).click();
  await expect(other.getByText('Amount: which is right?')).toHaveCount(0);
  await openHat(other);
  await expect(other.getByLabel('Amount')).toHaveValue('25.00');
  await other.context().close();
});

test('with syncing off, says when another device has a newer backup, and changes nothing by itself', async ({ page, browser }, { project }) => {
  const google = createPretendGoogle();
  await pretend(page, google);
  await connect(page);
  const other = await another(browser, project.use, google);
  const title = other.getByText(/has a newer backup$/);
  const reopen = async () => {
    await other.evaluate(() => { location.hash = '#/'; });
    await other.reload();
  };
  const backUp = async (amount: string) => {
    await openHat(page);
    await page.getByLabel('Amount').fill(amount);
    await save(page);
    const before = google.in('muz-core', 'backup').length;
    await page.evaluate(() => { location.hash = '#/backup'; });
    await page.getByRole('button', { name: 'Back up now' }).click();
    await expect.poll(() => google.in('muz-core', 'backup').length).toBe(before + 1);
  };
  await backUp('25');
  await reopen();
  await expect(title).toBeVisible();
  await other.getByRole('button', { name: 'Ignore' }).click();
  await expect(title).toHaveCount(0);
  await reopen();
  await other.waitForTimeout(1000);
  await expect(title).toHaveCount(0);

  await backUp('30');
  await reopen();
  await other.getByRole('button', { name: 'Look at it' }).click();
  await expect(other).toHaveURL(/#\/restore\//);
  await other.getByLabel(/passphrase/i).first().fill(PASSPHRASE);
  await other.getByRole('button', { name: /^(Unlock|Open)/ }).click();
  // At midnight, where the test pretends to be, the backup is yesterday's.
  await expect(other.getByRole('heading', { name: /^Backup from (?:today|yesterday)/ })).toBeVisible();
  await other.evaluate(() => { location.hash = '#/'; });
  await expect(title).toHaveCount(0);
  await expect(other.getByRole('button', { name: /^Hat/ })).toHaveCount(0);
  await other.context().close();
});
