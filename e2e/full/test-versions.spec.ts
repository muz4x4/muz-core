import { expect, test, type Page } from '@playwright/test';
import { addItem, backToList, skipSetup } from '../steps';
import { VERSIONS } from './builds';
import { openSite } from './site';

const pill = (page: Page, version: string) => page.getByRole('button', { name: `Version ${version}`, exact: true });
const TITLES = ['Hat', 'Scarf', 'Gloves'];

/** Every item is there, with the same amount, in the app's own list or the plain one. */
async function expectAllItems(page: Page): Promise<void> {
  for (const [place, title] of TITLES.entries()) await expect(page.getByRole('button', { name: new RegExp(`^${title}.*${(place + 1) * 10}`) })).toBeVisible();
}
/** As when the user comes back to the app. Nothing is tapped. */
const comeBack = (page: Page) => page.evaluate(() => { document.dispatchEvent(new Event('visibilitychange')); });
async function openDetails(page: Page): Promise<void> {
  await page.evaluate(() => { location.hash = '#/test-version'; });
  await expect(page.getByText('What should have happened')).toBeVisible();
}
const goHome = (page: Page) => page.evaluate(() => { location.hash = '#/'; });

test('every kind of test version, then a normal release, with the same data all the way', async ({ page }) => {
  test.setTimeout(150_000);
  const first = VERSIONS.first;
  const site = await openSite(first.folder);
  const update = async (next: { folder: string; version: string }) => {
    site.release(next.folder);
    await comeBack(page);
    // It downloads and switches by itself.
    await expect(pill(page, next.version)).toBeVisible({ timeout: 25_000 });
  };
  try {
    await page.goto(site.address);
    await skipSetup(page);
    for (const [place, title] of TITLES.entries()) await addItem(page, title, String((place + 1) * 10));
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
    // Opening it again clears Undo, which an update would wait for.
    await page.reload();

    await update(VERSIONS.plain);
    await expectAllItems(page);
    await openDetails(page);
    await expect(page.getByText('3 before, 3 now')).toBeVisible();
    await goHome(page);

    await update(VERSIONS.works);
    await expectAllItems(page);
    await openDetails(page);
    await expect(page.getByText(/In Restore, from today/)).toBeVisible();
    await page.evaluate(() => { location.hash = '#/restore'; });
    await expect(page.getByText(/app 0\.\d+\.\d+-t1, 3 items/)).toBeVisible();
    await goHome(page);

    await update(VERSIONS.fails);
    await expect(page.getByRole('alert')).toContainText('Why: This test version is meant to fail, and it did.');
    await expectAllItems(page);
    await expect(page.getByRole('button', { name: 'Add item' })).toBeHidden();
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByRole('alert')).toContainText('meant to fail');
    await expectAllItems(page);

    // The next plain update fixes it.
    await update(VERSIONS.fixed);
    await expect(page.getByRole('alert')).toBeHidden();
    await expectAllItems(page);

    // Closed part way through a slow one.
    const slow = VERSIONS.slow;
    site.release(slow.folder);
    await comeBack(page);
    await expect(page.getByRole('heading', { name: 'Updating your data' })).toBeVisible({ timeout: 25_000 });
    await page.reload();
    await expect(page.getByRole('alert')).toContainText('The app was closed before the update had finished.');
    await expectAllItems(page);
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByRole('heading', { name: 'Updating your data' })).toBeVisible();
    await expect(pill(page, slow.version)).toBeVisible();
    await expect(page.getByRole('alert')).toBeHidden();
    await expectAllItems(page);

    await update(VERSIONS.release);
    await expectAllItems(page);
    await addItem(page, 'Boots', '40');
    await backToList(page);
    await expectAllItems(page);
  } finally {
    site.close();
  }
});

test('a device that missed several versions catches up in one go', async ({ page }) => {
  test.setTimeout(90_000);
  const site = await openSite(VERSIONS.first.folder);
  try {
    await page.goto(site.address);
    await skipSetup(page);
    for (const [place, title] of TITLES.entries()) await addItem(page, title, String((place + 1) * 10));
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
    await page.reload();
    const next = VERSIONS.release;
    site.release(next.folder);
    await comeBack(page);
    await expect(pill(page, next.version)).toBeVisible({ timeout: 25_000 });
    await expectAllItems(page);
  } finally {
    site.close();
  }
});

// Until it is opened a second time, a new copy isn't run from its stored files, and hears less about new versions.
test('a new copy of the app gets its first update by itself, however slowly it arrives', async ({ page }) => {
  test.setTimeout(60_000);
  const site = await openSite(VERSIONS.first.folder);
  try {
    await page.goto(site.address);
    await skipSetup(page);
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
    expect(await page.evaluate(() => navigator.serviceWorker.controller)).toBeNull();
    site.slowDown(3_000);
    site.release(VERSIONS.plain.folder);
    await comeBack(page);
    await expect(pill(page, VERSIONS.plain.version)).toBeVisible({ timeout: 40_000 });
    expect(await page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
  } finally {
    site.close();
  }
});
