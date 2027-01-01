import { expect, test, type Browser, type BrowserContextOptions, type Page } from '@playwright/test';
import { createPretendGoogle, type PretendGoogle } from '../src/core/drive/pretendGoogle';
import { connect, goThroughGoogle, moreOptions, pretend } from './googleSteps';
import { addItem, backToList, choosePassphrase, PASSPHRASE, skipSetup } from './steps';

/** Two devices and a pretend Google, so this is no proof of the real one. */
test.use({ serviceWorkers: 'block' });

const sign = (page: Page) => page.getByRole('button', { name: /^Syncing: / });
const openSync = (page: Page) => page.evaluate(() => { location.hash = '#/sync'; });
const turnOn = (page: Page) => page.getByRole('button', { name: 'Turn on syncing' }).click();
const syncNow = async (page: Page) => {
  await openSync(page);
  await page.getByRole('button', { name: 'Sync now' }).click();
  await expect(page.getByRole('button', { name: 'Sync now' })).toBeEnabled();
};
const isSynced = (page: Page) => expect(sign(page)).toHaveAccessibleName('Syncing: synced');

/** A second device, signed in, with a passphrase of its own. */
async function another(browser: Browser, use: object, google: PretendGoogle): Promise<Page> {
  const page = await (await browser.newContext({ ...use as BrowserContextOptions, serviceWorkers: 'block' })).newPage();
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
  await expect(sign(page)).toHaveCount(0);
  await openSync(page);
  await turnOn(page);
  await isSynced(page);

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
  await other.context().setOffline(true);
  for (const [device, amount] of [[page, '25'], [other, '30']] as const) {
    await device.evaluate(() => { location.hash = '#/'; });
    await device.getByRole('button', { name: /^Hat/ }).click();
    await device.getByLabel('Amount').fill(amount);
    await device.getByRole('button', { name: 'Save', exact: true }).click();
  }
  await syncNow(page);
  await isSynced(page);
  await other.context().setOffline(false);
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
  await isSynced(page);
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
  await expect(sign(other)).toHaveCount(0);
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
