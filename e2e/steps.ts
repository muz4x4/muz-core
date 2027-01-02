import { expect, type Page } from '@playwright/test';

/** Steps that several tests share. */
export const PASSPHRASE = 'made up words for tests';

export async function skipSetup(page: Page): Promise<void> {
  await page.getByRole('button', { name: /^Set up/ }).click();
  await pastTheIcon(page);
  const isNew = page.getByRole('button', { name: /^No, start new/ });
  if (await isNew.isVisible()) await isNew.click();
  // The first is where the app has a passphrase, and the second where it has none.
  await page.getByRole('button', { name: /^(Not now|Keep data on this device only)$/ }).click();
  await expect(page.getByText('Nothing here yet')).toBeVisible();
}

/** Past the icon and the first question. */
export async function startNew(page: Page): Promise<void> {
  await pastTheIcon(page);
  await page.getByRole('button', { name: /^No, start new/ }).click();
}
/** The step for the icon isn't there once the app is open from it. */
export async function pastTheIcon(page: Page): Promise<void> {
  const skip = page.getByRole('button', { name: 'Skip this and carry on here' });
  const question = page.getByRole('heading', { name: /^(Have you used|Set up your own data)/ });
  await expect(skip.or(question)).toBeVisible();
  if (await skip.isVisible()) await skip.click();
}

/** The Restore screen, on a device that has nothing yet. */
export async function openRestore(page: Page): Promise<void> {
  await skipSetup(page);
  await page.evaluate(() => { location.hash = '#/restore'; });
  await expect(page.getByRole('heading', { name: 'Restore', exact: true })).toBeVisible();
}

export async function addItem(page: Page, title: string, amount: string): Promise<void> {
  await page.getByRole('button', { name: 'Add item' }).click();
  await page.getByLabel('Title', { exact: true }).fill(title);
  await page.getByLabel('Amount').fill(amount);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('button', { name: new RegExp(`^${title}`) })).toBeVisible();
}

/** On a wide screen the list is already beside the item. */
export async function backToList(page: Page): Promise<void> {
  const back = page.getByRole('button', { name: 'Back', exact: true });
  if (await back.isVisible()) await back.click();
}

export async function choosePassphrase(page: Page, passphrase = PASSPHRASE): Promise<void> {
  await page.getByRole('button', { name: /^Use one I already have/ }).click();
  await page.getByLabel('Your own passphrase').fill(passphrase);
  await page.getByRole('button', { name: 'Use this passphrase' }).click();
}
