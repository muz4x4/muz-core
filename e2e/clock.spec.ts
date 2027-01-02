import { expect, test, type Page } from '@playwright/test';
import { createPretendGoogle } from '../src/core/drive/pretendGoogle';
import { connect, LOCKED_APP, pretend } from './googleSteps';
import { pastTheIcon } from './steps';

/** A clock changed inside the page, so this is no proof of a real device's settings. The time it is compared with comes from the test's own server. */
test.use({ baseURL: LOCKED_APP, serviceWorkers: 'block' });

const HOUR = 3_600_000;
const putAhead = (page: Page, by: number) => page.addInitScript((ahead) => {
  const real = Date.now.bind(Date);
  Object.assign(window, { ahead });
  Date.now = () => real() + (window as unknown as { ahead: number }).ahead;
}, by);
const putRight = (page: Page) => page.evaluate(() => { Object.assign(window, { ahead: 0 }); });
const warning = (page: Page) => page.getByRole('heading', { name: /^This device’s clock is/ });

test('setup warns of a wrong clock, and stops once it is right', async ({ page }) => {
  await pretend(page, createPretendGoogle());
  await putAhead(page, 3 * HOUR);
  await page.goto('./');
  await page.getByRole('button', { name: /^Set up/ }).click();
  await expect(warning(page)).toHaveText('This device’s clock is about 3 hours ahead');
  // It is there on each step, and holds nobody up.
  await pastTheIcon(page);
  await expect(warning(page)).toBeVisible();
  await page.getByRole('button', { name: 'Check again' }).click();
  await expect(page.getByText('It’s still wrong.')).toBeVisible();
  await putRight(page);
  await page.getByRole('button', { name: 'Check again' }).click();
  await expect(warning(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^No, start new/ })).toBeVisible();
});

test('a right clock gets no warning, and a wrong one does on every screen once syncing is on', async ({ page }) => {
  await pretend(page, createPretendGoogle());
  const isAnswered = page.waitForResponse(/version\.json\?clock=/);
  await connect(page);
  await isAnswered;
  await page.evaluate(() => { location.hash = '#/sync'; });
  await page.getByRole('button', { name: 'Turn on syncing' }).click();
  await expect(page.getByRole('button', { name: 'Sync now' })).toBeEnabled();
  await expect(page.getByText(/clock is about/)).toHaveCount(0);

  await putAhead(page, -HOUR);
  await page.evaluate(() => { location.hash = '#/'; });
  await page.reload();
  await expect(page.getByText('This device’s clock is about 1 hour behind')).toBeVisible();
  await page.getByRole('button', { name: 'How to fix it' }).click();
  await expect(warning(page)).toBeVisible();
  await expect(page.getByText(/^To fix it:/)).toBeVisible();
  await page.evaluate(() => { location.hash = '#/'; });
  await page.getByRole('button', { name: 'Not now' }).click();
  await expect(page.getByText(/clock is about/)).toHaveCount(0);
});
