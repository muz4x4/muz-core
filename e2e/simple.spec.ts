import { expect, test, type BrowserContextOptions, type Page } from '@playwright/test';
import { createPretendGoogle, type PretendGoogle } from '../src/core/drive/pretendGoogle';
import { connect, goThroughGoogle, light, LOCKED_APP, pretend } from './googleSteps';
import { addItem, PASSPHRASE, pastTheIcon } from './steps';

/** Setup with Google only, as Muz Core itself has it. A pretend Google, so this is no proof of the real one. */
test.use({ serviceWorkers: 'block' });

const sign = (page: Page) => page.getByRole('button', { name: /^Syncing: / });
const continueWithGoogle = (page: Page) => goThroughGoogle(page, page.getByRole('button', { name: 'Continue with Google' }));
async function toTheIntro(page: Page, google: PretendGoogle): Promise<void> {
  await pretend(page, google);
  await page.goto('./');
  await page.getByRole('button', { name: /^Set up my own data/ }).click();
  await pastTheIcon(page);
}

test('a first device needs only Google, and a second one then gets the data by itself', async ({ page, browser }, { project }) => {
  const google = createPretendGoogle();
  await toTheIntro(page, google);
  const steps = page.getByRole('list', { name: 'Steps' });
  await expect(steps.locator('[aria-current]')).toHaveText('Google');
  const isPhone = /iPhone|iPad/.test((project.use as BrowserContextOptions).userAgent ?? '');
  await expect(page.getByText('Opened from your icon')).toHaveCount(isPhone ? 1 : 0);
  await continueWithGoogle(page);
  await expect(page.getByRole('heading', { name: 'You’re all set' })).toBeVisible();
  await expect(steps.locator('[aria-current]')).toHaveText('Done');
  await page.getByRole('button', { name: 'Go to my data' }).click();
  await addItem(page, 'Hat', '20');
  await page.evaluate(() => { location.hash = '#/sync'; });
  await page.getByRole('button', { name: 'Sync now' }).click();
  await expect(page.getByRole('heading', { name: /^On here/ })).toBeVisible();

  const other = await (await browser.newContext({ ...project.use as BrowserContextOptions, serviceWorkers: 'block' })).newPage();
  await toTheIntro(other, google);
  await continueWithGoogle(other);
  await expect(other.getByText('1 item')).toBeVisible();
  await other.getByRole('button', { name: 'Go to my data' }).click();
  await expect(other.getByRole('button', { name: /^Hat/ })).toBeVisible();
  await expect(sign(other)).toHaveAccessibleName('Syncing: synced');
  await other.context().close();
});

test('data can stay on this device only, and nothing goes to Google', async ({ page }) => {
  const google = createPretendGoogle();
  await toTheIntro(page, google);
  await page.getByRole('button', { name: 'Keep data on this device only' }).click();
  await addItem(page, 'Hat', '20');
  await light(page).click();
  await expect(page.getByRole('button', { name: 'Connect Google Drive' })).toBeVisible();
  expect(google.asked).toEqual([]);
});

test('a new device says what to do when the others still lock what they send', async ({ page, browser }, { project }) => {
  const google = createPretendGoogle();
  const old = await (await browser.newContext({ ...project.use as BrowserContextOptions, serviceWorkers: 'block', baseURL: LOCKED_APP })).newPage();
  await pretend(old, google);
  await connect(old);
  await old.evaluate(() => { location.hash = '#/sync'; });
  await old.getByRole('button', { name: 'Turn on syncing' }).click();
  await expect(sign(old)).toHaveAccessibleName('Syncing: no other device yet');
  await old.context().close();

  await toTheIntro(page, google);
  await continueWithGoogle(page);
  await expect(page.getByText(/^Or open Muz Core on/)).toBeVisible();
  await page.getByLabel(/^The passphrase .* uses$/).fill(PASSPHRASE);
  await page.getByRole('button', { name: 'Get my data', exact: true }).click();
  await expect(page.getByText('1 item')).toBeVisible();
});
