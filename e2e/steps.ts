import { expect, type Page } from '@playwright/test';
import { gunzipSync } from 'node:zlib';

/** Steps that several tests share. */
export const PASSPHRASE = 'made up words for tests';
/** All that anyone could read in a backup without its passphrase. An unlocked one is only zipped. */
export function readableIn(backup: string): string {
  const { data } = JSON.parse(backup) as { data: string };
  const bytes = Buffer.from(data, 'base64');
  try {
    return gunzipSync(bytes).toString();
  } catch {
    return bytes.toString();
  }
}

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
/** On an iPhone or iPad setup goes on only from the icon. Elsewhere the step can be skipped. */
export async function pastTheIcon(page: Page): Promise<void> {
  const skip = page.getByRole('button', { name: 'Skip this and carry on here' });
  const onlyThere = page.getByText(/^Add .* from the icon to set up/);
  const question = page.getByRole('heading', { name: /^(Have you used|Set up your own data|Keep a copy in your Google Drive)/ });
  await expect(skip.or(onlyThere).or(question)).toBeVisible();
  if (await onlyThere.isVisible()) {
    await fromTheIcon(page);
    await expect(question).toBeVisible();
  } else if (await skip.isVisible()) await skip.click();
}
/**
 * As if it were opened from its icon from now on. Here the icon has what the browser had, which a real one doesn't.
 * The page isn't loaded again: in Playwright's WebKit, doing that while the service worker is still installing leaves
 * every later look for an update without an answer.
 */
export async function fromTheIcon(page: Page): Promise<void> {
  const isIcon = () => void Object.defineProperty(navigator, 'standalone', { value: true, configurable: true });
  await page.addInitScript(isIcon);
  await page.evaluate(isIcon);
  const place = new URL(page.url()).hash;
  await page.evaluate(() => { location.hash = '#/'; });
  await expect(page.getByRole('heading', { name: /^Welcome to/ })).toBeVisible();
  await page.evaluate((hash) => { location.hash = hash; }, place);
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
