import { expect, test, type Page } from '@playwright/test';
import { config } from '../../src/app/config';
import { addItem, backToList, skipSetup } from '../steps';
import { VERSIONS } from './builds';
import { explainFailure, openSite } from './site';

test.afterEach(({ page }, info) => explainFailure(page, info));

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
    await expect(page.getByText(/^App 0\.\d+\.\d+-t1, 3 items/)).toBeVisible();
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

for (const isOnline of [true, false]) test(`with an older version waiting, one tap goes to ${isOnline ? 'the newest' : 'that one if there is no connection'}`, async ({ page }) => {
  const [next, other] = isOnline ? [VERSIONS.works, VERSIONS.plain] : [VERSIONS.plain, VERSIONS.works];
  test.setTimeout(60_000);
  const site = await openSite(VERSIONS.first.folder);
  try {
    await page.goto(site.address);
    await skipSetup(page);
    await addItem(page, 'Hat', '20');
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
    await site.waitForLook(() => page.reload());
    // Undo holds the update back, so it waits.
    await page.getByRole('checkbox', { name: 'Hat is done' }).click();
    site.release(VERSIONS.plain.folder);
    await page.evaluate(async () => { await (await navigator.serviceWorker.getRegistration())?.update(); });
    await expect(page.getByText('You can still undo your last change')).toBeVisible();
    site.release(VERSIONS.works.folder);
    if (!isOnline) site.goDown();
    await page.getByRole('button', { name: 'Update now' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Update now' }).click();
    await expect(pill(page, next.version)).toBeVisible({ timeout: 20_000 });
    // It moves on from the older one by itself, so only the history shows whether it stopped there.
    const opened = await page.evaluate((key) => localStorage.getItem(key), `${config.repoName}:update-history`);
    expect(opened).toContain(`Opened version ${next.version}`);
    expect(opened).not.toContain(`Opened version ${other.version}`);
    await expect(page.getByRole('checkbox', { name: 'Hat is done' })).toBeChecked();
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

test('a page of the old version that opens just as the new one takes over still updates by itself', async ({ page }, { project }) => {
  // It takes over a minute, and the size of the screen makes no difference.
  test.skip(!['chromium-phone', 'webkit-tablet'].includes(project.name));
  test.setTimeout(120_000);
  const site = await openSite(VERSIONS.first.folder);
  try {
    await page.goto(site.address);
    await skipSetup(page);
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
    // The new version takes over once the old page is here, but before the app in it has looked.
    await page.addInitScript(() => {
      if (sessionStorage.getItem('has-raced')) return;
      const ask = navigator.serviceWorker.getRegistration.bind(navigator.serviceWorker);
      navigator.serviceWorker.getRegistration = async () => {
        const found = await ask();
        const waiting = found?.waiting;
        if (!waiting || sessionStorage.getItem('has-raced')) return found;
        sessionStorage.setItem('has-raced', 'yes');
        const isOver = new Promise((resolve) => { navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true }); });
        waiting.postMessage({ type: 'SKIP_WAITING' });
        await isOver;
        return ask();
      };
    });
    await page.evaluate(() => { location.hash = '#/backup'; });
    await page.reload();
    site.release(VERSIONS.plain.folder);
    // The open Backup screen holds the update, so it is only stored.
    await page.evaluate(async () => { await (await navigator.serviceWorker.getRegistration())?.update(); });
    await expect(page.getByText('Finish or leave this screen to update.')).toBeVisible({ timeout: 15_000 });
    await page.evaluate(() => { history.replaceState(null, '', '#/'); });
    await page.reload();
    await expect(pill(page, VERSIONS.plain.version)).toBeVisible({ timeout: 80_000 });
    expect(await page.evaluate(() => sessionStorage.getItem('has-raced'))).toBe('yes');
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

test('a script that arrives slowly but steadily is waited for, on a first visit and in an update', async ({ page }) => {
  test.setTimeout(60_000);
  const site = await openSite(VERSIONS.first.folder);
  try {
    site.trickleScript(6_000);
    await page.goto(site.address, { waitUntil: 'commit' });
    await expect(page.getByRole('heading', { name: 'Still opening' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Open again' })).toBeHidden();
    await skipSetup(page);
    await expect(page.getByRole('heading', { name: 'Still opening' })).toBeHidden();
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
    // Longer than the time after which a file that has gone quiet is dropped.
    site.trickleScript(8_000);
    site.release(VERSIONS.plain.folder);
    await comeBack(page);
    await expect(pill(page, VERSIONS.plain.version)).toBeVisible({ timeout: 25_000 });
  } finally {
    site.close();
  }
});

/** A copy whose stored page asks for a script that is gone. Older versions stored no `start-help.js` with it. */
async function breakStoredPage(page: Page, hasHelp: boolean): Promise<void> {
  await page.evaluate(async (keepsHelp) => {
    for (const name of await caches.keys()) {
      const cache = await caches.open(name);
      for (const request of await cache.keys()) {
        if (!new URL(request.url).pathname.endsWith('/index.html')) continue;
        const words = (await (await cache.match(request))?.text() ?? '').replace(/assets\/index-[^"]*\.js/, 'assets/index-gone.js');
        await cache.put(request, new Response(keepsHelp ? words : words.replace(/<script src="[^"]*start-help.js"><\/script>/, ''), { headers: { 'Content-Type': 'text/html' } }));
      }
    }
  }, hasHelp);
}
const isBlank = (page: Page) => page.evaluate(() => document.getElementById('root')?.childElementCount === 0);

test.describe('when the page and the files of a version don’t match', () => {
  test.setTimeout(60_000);
  let site: Awaited<ReturnType<typeof openSite>>;
  test.beforeEach(async ({ page }) => {
    site = await openSite(VERSIONS.first.folder);
    await page.goto(site.address);
    await skipSetup(page);
    await addItem(page, 'Hat', '10');
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
    await page.reload();
    await expect(page.getByRole('button', { name: /^Hat/ })).toBeVisible();
  });
  test.afterEach(() => site.close());

  test('the page of an older version is refused, and the update arrives once the right one does', async ({ page }) => {
    site.releaseWithOldPage(VERSIONS.plain.folder);
    await comeBack(page);
    await page.waitForTimeout(4_000);
    await page.reload();
    await expect(pill(page, VERSIONS.first.version)).toBeVisible();
    site.pageArrives();
    await comeBack(page);
    await expect(pill(page, VERSIONS.plain.version)).toBeVisible({ timeout: 25_000 });
    await expect(page.getByRole('button', { name: /^Hat/ })).toBeVisible();
  });

  for (const isLeftOpen of [false, true]) {
    test(`a copy that opens blank is repaired by the next version, ${isLeftOpen ? 'also if it was left open and blank meanwhile' : 'without a touch'}, and saved data stays`, async ({ page, context }) => {
      await breakStoredPage(page, false);
      await page.reload();
      await page.waitForTimeout(1_000);
      expect(await isBlank(page)).toBe(true);
      site.release(VERSIONS.plain.folder);
      if (isLeftOpen) {
        await page.reload();
        await page.waitForTimeout(5_000);
      }
      await page.close();
      const reopened = await context.newPage();
      await reopened.goto(site.address);
      await expect(pill(reopened, VERSIONS.plain.version)).toBeVisible({ timeout: 25_000 });
      await expect(reopened.getByRole('button', { name: /^Hat/ })).toBeVisible();
    });
  }

  test('a copy that can’t start repairs itself at once, and saved data stays', async ({ page }) => {
    await breakStoredPage(page, true);
    await page.reload();
    await expect(page.getByRole('button', { name: /^Hat/ })).toBeVisible({ timeout: 15_000 });
  });

  test('a copy that can’t start or be fetched says so, and opens again when asked', async ({ page }) => {
    await breakStoredPage(page, true);
    site.goDown();
    await page.reload();
    await expect(page.getByRole('heading', { name: 'The app didn’t open' })).toBeVisible({ timeout: 15_000 });
    const again = page.getByRole('button', { name: 'Open again' });
    await again.click();
    await expect(page.getByText('can’t be fetched just now')).toBeVisible();
    site.comeBackUp();
    await again.click();
    await expect(page.getByRole('button', { name: /^Hat/ })).toBeVisible({ timeout: 15_000 });
  });

  test('a copy that can’t start keeps its files while the address still has the old page', async ({ page }) => {
    await breakStoredPage(page, true);
    site.releaseWithOldPage(VERSIONS.plain.folder);
    await page.reload();
    await expect(page.getByRole('heading', { name: 'The app didn’t open' })).toBeVisible({ timeout: 15_000 });
    expect(await page.evaluate(async () => (await caches.keys()).length)).toBeGreaterThan(0);
    site.pageArrives();
    await page.getByRole('button', { name: 'Open again' }).click();
    await expect(pill(page, VERSIONS.plain.version)).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('button', { name: /^Hat/ })).toBeVisible();
  });
});
