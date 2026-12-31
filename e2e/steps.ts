import { expect, type Page } from '@playwright/test';

/** Steps that several tests share. */
export const PASSPHRASE = 'made up words for tests';

export async function skipSetup(page: Page): Promise<void> {
  await page.getByRole('button', { name: /^Set up/ }).click();
  await page.getByRole('button', { name: /^(Skip this and carry on here|Next)$/ }).click();
  await page.getByRole('button', { name: 'Skip', exact: true }).click();
  await page.getByRole('button', { name: 'Skip', exact: true }).click();
  await expect(page.getByText('Nothing here yet')).toBeVisible();
}

export async function addItem(page: Page, title: string, amount: string): Promise<void> {
  await page.getByRole('button', { name: 'Add item' }).click();
  // On a wide screen the item that was open before shows for a moment.
  await expect(page.getByLabel('Title', { exact: true })).toHaveValue('');
  await page.getByLabel('Title', { exact: true }).fill(title);
  await page.getByLabel('Amount').fill(amount);
  await expect(page.getByText('Every change saves by itself')).toBeVisible();
  await backToList(page);
  await expect(page.getByRole('button', { name: new RegExp(`^${title}`) })).toBeVisible();
}

/** On a wide screen the list is already beside the item. */
export async function backToList(page: Page): Promise<void> {
  const back = page.getByRole('button', { name: 'Back', exact: true });
  if (await back.isVisible()) await back.click();
}

export async function choosePassphrase(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Type my own instead' }).click();
  await page.getByLabel('Your own passphrase').fill(PASSPHRASE);
  await page.getByLabel('Type it again').fill(PASSPHRASE);
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Use this passphrase' }).click();
}
