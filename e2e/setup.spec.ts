import { expect, test, type Browser, type BrowserContextOptions, type Page } from '@playwright/test';
import { createPretendGoogle, type PretendGoogle } from '../src/core/drive/pretendGoogle';
import { connect, goThroughGoogle, light, LOCKED_APP, pretend } from './googleSteps';
import { addItem, choosePassphrase, PASSPHRASE, pastTheIcon, startNew } from './steps';

/** A pretend Google, so this is no proof of the real one. */
test.use({ baseURL: LOCKED_APP, serviceWorkers: 'block' });

const sign = (page: Page) => page.getByRole('button', { name: /^Syncing: / });
const allSet = (page: Page) => expect(page.getByRole('heading', { name: 'You’re all set' })).toBeVisible();
const finish = (page: Page) => page.getByRole('button', { name: 'Finish' }).click();

/** As after the app was removed: nothing on the device, and everything still in Drive. */
async function addAgain(browser: Browser, use: object, google: PretendGoogle): Promise<Page> {
  const page = await (await browser.newContext({ ...use as BrowserContextOptions, serviceWorkers: 'block', baseURL: LOCKED_APP })).newPage();
  await pretend(page, google);
  await page.goto('./');
  await page.getByRole('button', { name: /^Set up/ }).click();
  await pastTheIcon(page);
  return page;
}
async function getMyData(page: Page): Promise<void> {
  await page.getByRole('button', { name: /^Yes, get my data/ }).click();
  await page.getByRole('button', { name: /^In Google Drive/ }).click();
  await goThroughGoogle(page, page.getByRole('button', { name: 'Sign in to Google' }));
}

test('somebody new chooses a passphrase and connects Google Drive, which backs up and syncs', async ({ page }) => {
  await pretend(page, createPretendGoogle());
  await page.goto('./');
  await page.getByRole('button', { name: /^Set up/ }).click();
  await startNew(page);
  await choosePassphrase(page);
  await goThroughGoogle(page, page.getByRole('button', { name: 'Connect Google Drive' }));
  await allSet(page);
  await expect(page.getByText('Syncing is on.')).toBeVisible();
  await finish(page);
  await expect(page.getByText('Nothing here yet')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Finish setup' })).toHaveCount(0);
  await expect(sign(page)).toHaveAccessibleName('Syncing: no other device yet');
});

test('the app added again gets its data from what the others sync', async ({ page, browser }, { project }) => {
  const google = createPretendGoogle();
  await pretend(page, google);
  await connect(page);
  await page.evaluate(() => { location.hash = '#/sync'; });
  await page.getByRole('button', { name: 'Turn on syncing' }).click();
  await expect(sign(page)).toHaveAccessibleName('Syncing: no other device yet');

  const again = await addAgain(browser, project.use, google);
  await getMyData(again);
  await expect(again.getByRole('heading', { name: /^Type the passphrase you chose on/ })).toBeVisible();
  // In the wrong account, or from a device that is long gone, the passphrase would never be right.
  await expect(again.getByText(/last shared/)).toHaveCount(0);
  await again.getByRole('button', { name: /^I can’t find it/ }).click();
  await expect(again.getByText(/last shared/)).toBeVisible();
  await again.getByRole('button', { name: 'Use another Google account' }).click();
  await goThroughGoogle(again, again.getByRole('button', { name: 'Sign in to Google' }));
  await again.getByLabel(/^The passphrase .* uses$/).fill(PASSPHRASE);
  // Sending takes a while on a real connection. Somebody who finishes before it is done must not be brought back.
  await again.route(/\/upload\//, async (route) => { await new Promise((done) => setTimeout(done, 1000)); await route.fallback(); });
  await again.getByRole('button', { name: 'Get my data', exact: true }).click();
  await allSet(again);
  await expect(again.getByText('1 item')).toBeVisible();
  await finish(again);
  await expect(again.getByRole('button', { name: /^Hat/ })).toBeVisible();
  await expect(sign(again)).toHaveAccessibleName('Syncing: synced');
  await expect(again.getByRole('button', { name: /^Hat/ })).toBeVisible();

  // Somebody who says that they're new finds out as well.
  const mistaken = await addAgain(browser, project.use, google);
  await startNew(mistaken);
  await choosePassphrase(mistaken, 'words from another device');
  await goThroughGoogle(mistaken, mistaken.getByRole('button', { name: 'Connect Google Drive' }));
  await expect(mistaken.getByRole('heading', { name: /^Type the passphrase you chose on/ })).toBeVisible();

  // The passphrase is lost, and two old installs have files there.
  await mistaken.getByRole('button', { name: /^I can’t find it/ }).click();
  await mistaken.getByRole('button', { name: 'I don’t have that passphrase' }).click();
  await expect(mistaken.getByRole('alertdialog').getByRole('listitem')).toHaveCount(2);
  await mistaken.getByRole('button', { name: 'Leave them out' }).click();
  await allSet(mistaken);
  await expect(mistaken.getByText('Syncing is on.')).toBeVisible();
  for (const one of [again, mistaken]) await one.context().close();
});

test('the app added again gets its data from a backup if nothing synced', async ({ page, browser }, { project }) => {
  const google = createPretendGoogle();
  await pretend(page, google);
  await connect(page);
  await page.getByRole('button', { name: 'Back up now' }).click();
  await expect(light(page)).toHaveAccessibleName('Backup: nothing to back up');

  const again = await addAgain(browser, project.use, google);
  await getMyData(again);
  await expect(again.getByRole('heading', { name: 'Choose a backup' })).toBeVisible();
  await expect(again.getByRole('button', { name: /^Start new instead/ })).toBeVisible();
  await again.getByRole('button', { name: /The newest/ }).click();
  await again.getByLabel(/^The passphrase/).fill(PASSPHRASE);
  await again.getByRole('button', { name: 'Unlock and check' }).click();
  await again.getByRole('button', { name: 'Restore', exact: true }).click();
  await allSet(again);
  await finish(again);
  await expect(again.getByRole('button', { name: /^Hat/ })).toBeVisible();
  await addItem(again, 'Scarf', '5');
  await again.context().close();
});

test('a passphrase that the device fills in isn’t asked for twice, and a typed one is', async ({ page }) => {
  await pretend(page, createPretendGoogle());
  await page.goto('./');
  await page.getByRole('button', { name: /^Set up/ }).click();
  await startNew(page);
  await page.getByRole('button', { name: /^Use one I already have/ }).click();
  const [own, again] = [page.getByLabel('Your own passphrase'), page.getByLabel('Type it again')];
  await own.pressSequentially('typed by hand');
  await expect(again).toHaveValue('');
  await expect(page.getByRole('button', { name: 'Type it again in the box above' })).toBeVisible();
  await again.pressSequentially('typed by hand');
  await expect(page.getByRole('button', { name: 'Tick the box above to go on' })).toBeVisible();
  await own.fill('');
  await own.fill(PASSPHRASE);
  // It is saved already, so there is nothing to type again or to promise.
  await expect(again).toHaveCount(0);
  await expect(page.getByRole('checkbox')).toHaveCount(0);
  await page.getByRole('button', { name: 'Use this passphrase' }).click();
  await expect(page.getByRole('button', { name: 'Connect Google Drive' })).toBeVisible();
  // As for somebody who was part way through the setup of an older version, which had no steps in its address.
  await page.evaluate(() => { location.hash = '#/setup'; });
  await page.reload();
  const skip = page.getByRole('button', { name: 'Skip this and carry on here' });
  const connectButton = page.getByRole('button', { name: 'Connect Google Drive' });
  await expect(skip.or(connectButton)).toBeVisible();
  if (await skip.isVisible()) await skip.click();
  await expect(connectButton).toBeVisible();
});

test('four new words are chosen with one tick, and no password box is tapped', async ({ page }) => {
  await pretend(page, createPretendGoogle());
  await page.goto('./');
  await page.getByRole('button', { name: /^Set up/ }).click();
  await startNew(page);
  await page.getByRole('button', { name: /^Make me a new one/ }).click();
  await expect(page.getByTestId('words')).toHaveText(/^\S+( \S+){3}$/);
  await expect(page.getByRole('textbox')).toHaveCount(0);
  await page.getByRole('button', { name: 'Tick the box above to go on' }).click();
  await expect(page.getByRole('checkbox')).toBeFocused();
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Use this passphrase' }).click();
  await expect(page.getByRole('button', { name: 'Connect Google Drive' })).toBeVisible();
});

test('going back from the first question finds the first screen, and a backup file brings data back', async ({ page }) => {
  await page.goto('./');
  await page.getByRole('button', { name: /^Set up/ }).click();
  await pastTheIcon(page);
  const first = page.getByRole('heading', { name: 'What would you like to do?' });
  await expect(async () => { if (!(await first.isVisible())) await page.getByRole('button', { name: 'Back', exact: true }).click(); await expect(first).toBeVisible({ timeout: 500 }); }).toPass();
  await page.getByRole('button', { name: /^Set up/ }).click();
  await pastTheIcon(page);
  await page.getByRole('button', { name: /^Yes, get my data/ }).click();
  await page.getByRole('button', { name: /^In a backup file/ }).click();
  await expect(page.getByRole('button', { name: 'Choose a saved file' })).toBeVisible();
});

test('says so when there is nothing in that Google account', async ({ page }) => {
  await pretend(page, createPretendGoogle());
  await page.goto('./');
  await page.getByRole('button', { name: /^Set up/ }).click();
  await pastTheIcon(page);
  await getMyData(page);
  await expect(page.getByText('There are no backups from this app in Google Drive.')).toBeVisible();
  await page.getByRole('button', { name: /^Use another Google account/ }).click();
  await expect(page.getByRole('button', { name: 'Sign in to Google' })).toBeVisible();
});
