import { expect, test, type BrowserContextOptions, type Locator, type Page } from '@playwright/test';
import { createPretendGoogle, type PretendGoogle } from '../src/core/drive/pretendGoogle';
import { addItem, backToList, choosePassphrase, PASSPHRASE, skipSetup } from './steps';

/** A pretend Google, so this is no proof of the real one. The service worker is off, because it would hide requests from the tests. */
test.use({ serviceWorkers: 'block' });

const problems = new WeakMap<Page, string[]>();
test.beforeEach(({ page }) => {
  const found: string[] = [];
  problems.set(page, found);
  page.on('pageerror', (error) => found.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error' && /Content Security Policy/i.test(message.text())) found.push(message.text()); });
});
test.afterEach(({ page }) => expect(problems.get(page)).toEqual([]));

const HEADERS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*', 'Access-Control-Expose-Headers': 'Location, Range' };
/** `answers` is what the sign-in page says each time, in order. The last one stays. */
async function pretend(page: Page, google: PretendGoogle, answers: Record<string, string>[] = [{ access_token: 'good-pass', expires_in: '3600' }]) {
  const visits: URLSearchParams[] = [];
  await page.route('https://accounts.google.com/**', (route) => {
    const asked = new URL(route.request().url()).searchParams;
    visits.push(asked);
    const answer = answers[Math.min(visits.length, answers.length) - 1];
    const back = `${asked.get('redirect_uri')}#${new URLSearchParams({ state: asked.get('state') ?? '', scope: asked.get('scope') ?? '', ...answer })}`;
    // A redirect given here isn't followed in every engine, so the pretend page moves on by itself.
    return route.fulfill({ contentType: 'text/html', body: `<script>location.replace(${JSON.stringify(back)})</script>` });
  });
  await page.route('https://www.googleapis.com/**', (route) => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: HEADERS });
    const found = google.answer(request.url(), request.method(), request.headers()['authorization']?.replace('Bearer ', ''), request.postDataBuffer() ?? '', request.headers());
    return found ? route.fulfill({ ...found, headers: { ...HEADERS, ...found.headers } }) : route.abort();
  });
  return visits;
}
const light = (page: Page) => page.getByRole('button', { name: /^Backup: / });

/**
 * Taps a button that goes to Google and straight back, and waits for the page that comes after. The screen before looks
 * the same, and moving the clock on while the page is leaving can wait for good in Safari's engine.
 */
async function goThroughGoogle(page: Page, button: Locator): Promise<void> {
  await page.evaluate(() => { document.documentElement.dataset['before'] = 'yes'; });
  await button.click();
  await expect(page.locator('html:not([data-before]) main')).toBeVisible();
}

async function connect(page: Page): Promise<void> {
  await page.goto('./');
  await skipSetup(page);
  await addItem(page, 'Hat', '20');
  await light(page).click();
  await page.getByRole('button', { name: 'Choose a passphrase first' }).click();
  await choosePassphrase(page);
  await goThroughGoogle(page, page.getByRole('button', { name: 'Connect Google Drive' }));
  await expect(page.getByRole('heading', { name: 'Google Drive', exact: true })).toBeVisible();
}

test('connects, backs up, and a new device restores it with the passphrase', async ({ page, browser }, { project }) => {
  const google = createPretendGoogle();
  await pretend(page, google);
  await connect(page);
  expect(page.url()).toMatch(/#\/backup$/);
  await page.getByRole('button', { name: 'Back up to Google Drive' }).click();
  await expect(page.getByText('Everything here is in it.')).toBeVisible();
  await expect(page.getByText('Muz Core takes up 1 KB there. Your Google Drive has 14.1 GB free of 15 GB.')).toBeVisible();
  await expect(light(page)).toHaveAccessibleName('Backup: nothing to back up');
  expect(google.in('muz-core', 'backup')).toHaveLength(1);
  expect(google.in('muz-core', 'backup')[0]?.text).not.toContain('Hat');

  await page.getByRole('button', { name: /^Restore/ }).click();
  await expect(page.getByRole('heading', { name: 'From this device' })).toBeVisible();
  await expect(page.getByText(/^1 item · 1 KB · Same as this device now/)).toBeVisible();

  await backToList(page);
  await backToList(page);
  await addItem(page, 'Scarf', '5');
  await light(page).click();
  await page.getByRole('button', { name: /^Restore/ }).click();
  await page.getByText('How backups work').click();
  await expect(page.getByText('is kept for a year')).toBeVisible();
  await page.getByRole('button', { name: /1 item/ }).click();
  await expect(page.getByText('Removes', { exact: true })).toBeVisible();
  await expect(page.getByRole('definition').filter({ hasText: /^Scarf$/ })).toBeVisible();

  const other = await (await browser.newContext({ ...project.use as BrowserContextOptions, serviceWorkers: 'block' })).newPage();
  await pretend(other, google);
  await other.goto('./');
  await other.getByRole('button', { name: /^Restore/ }).click();
  await other.getByRole('button', { name: 'Look in Google Drive' }).click();
  await other.getByRole('button', { name: /iPhone|iPad|Mac|Computer|Windows/ }).first().click();
  await other.getByLabel('Passphrase for this backup').fill('the wrong words here');
  await other.getByRole('button', { name: 'Unlock and check' }).click();
  await expect(other.getByText('doesn’t open this backup')).toBeVisible();
  await other.getByLabel('Passphrase for this backup').fill(PASSPHRASE);
  await other.getByRole('button', { name: 'Unlock and check' }).click();
  await expect(other.getByText('Kept until a newer one replaces it')).toBeVisible();
  await other.getByRole('button', { name: 'Restore', exact: true }).click();
  await expect(other.getByRole('button', { name: /^Hat/ })).toBeVisible();
  await other.context().close();
});

test('backs up by itself, and asks for a sign-in on whatever screen is open once Google wants one', async ({ page }) => {
  await page.clock.install();
  const google = createPretendGoogle();
  const visits = await pretend(page, google, [{ access_token: 'good-pass', expires_in: '3600' }, { error: 'interaction_required' }, { access_token: 'good-pass', expires_in: '3600' }]);
  await connect(page);
  await page.clock.runFor(30_000);
  await expect(light(page)).toHaveAccessibleName('Backup: nothing to back up');
  await backToList(page);
  await addItem(page, 'Scarf', '5');
  await backToList(page);
  // The clock also goes on by itself, and the app looks every 5 seconds.
  await page.clock.fastForward('02:00:00');
  const question = page.getByRole('alertdialog', { name: 'Sign in to Google' });
  await expect(question).toBeVisible({ timeout: 15_000 });
  expect(visits[1]?.get('prompt')).toBe('none');
  await goThroughGoogle(page, question.getByRole('button', { name: 'Sign in to Google' }));
  await expect(page.getByRole('heading', { name: 'Items' })).toBeVisible();
  await page.clock.runFor(30_000);
  await expect(light(page)).toHaveAccessibleName('Backup: nothing to back up');
});

test('says what went wrong, and the screens fit at 320 points', async ({ page }) => {
  const google = createPretendGoogle('a-rather-long-made-up-address-that-has-to-wrap-somewhere');
  await pretend(page, google);
  await connect(page);
  google.fault = { status: 403, body: 'storageQuotaExceeded' };
  await page.getByRole('button', { name: 'Back up to Google Drive' }).click();
  await expect(page.getByText('Your Google Drive is full.')).toBeVisible();
  await expect(light(page)).toHaveAccessibleName('Backup: changes not backed up');
  google.fault = null;
  google.quota = { limit: '16106127360', usage: '16000000000' };
  google.put({ name: 'Last month', createdTime: '2025-12-31T00:00:00Z', appProperties: { app: 'muz-core', role: 'backup', device: 'other', kind: 'iPad' }, text: 'x' });
  await page.getByRole('button', { name: 'Back up to Google Drive' }).click();
  await expect(page.getByText('Your Google Drive is nearly full.')).toBeVisible();
  await page.setViewportSize({ width: 320, height: 700 });
  for (const screen of ['backup', 'restore']) {
    await page.evaluate((name) => { location.hash = `#/${name}`; }, screen);
    await expect(page.getByRole('heading', { name: screen === 'backup' ? 'Backup' : 'Restore', exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), screen).toBeLessThanOrEqual(0);
  }
});
