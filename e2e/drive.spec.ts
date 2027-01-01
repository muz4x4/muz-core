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

const HEADERS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' };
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
    const found = google.answer(request.url(), request.method(), request.headers()['authorization']?.replace('Bearer ', ''), request.postData() ?? '');
    return found ? route.fulfill({ ...found, headers: HEADERS }) : route.abort();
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

async function connect(page: Page, passphrase = PASSPHRASE): Promise<void> {
  await page.goto('./');
  await skipSetup(page);
  await addItem(page, 'Hat', '20');
  await light(page).click();
  await page.getByRole('button', { name: 'Set up Google Drive' }).click();
  await choosePassphrase(page, passphrase);
  await goThroughGoogle(page, page.getByRole('button', { name: 'Connect Google Drive' }));
  await expect(page.getByRole('heading', { name: 'Restore', exact: true })).toBeVisible();
}
const backedUp = (page: Page) => page.getByText('in Google Drive. New changes go there by themselves.');
const moreOptions = (page: Page) => page.getByRole('button', { name: 'More options' }).click();
async function openAll(page: Page): Promise<void> {
  await moreOptions(page);
  await page.getByRole('button', { name: /^All backups/ }).click();
}
const theirPassphrase = (page: Page) => page.getByLabel(/^The passphrase .* used then$/);

test('connects, backs up, and a new device restores it with the passphrase', async ({ page, browser }, { project }) => {
  const google = createPretendGoogle();
  await pretend(page, google);
  await connect(page);
  expect(page.url()).toMatch(/#\/backup$/);
  await page.getByRole('button', { name: 'Back up now' }).click();
  await expect(backedUp(page)).toBeVisible();
  await moreOptions(page);
  await expect(page.getByText('Muz Core takes up 1 KB there. Your Google Drive has 14.1 GB free of 15 GB.')).toBeVisible();
  await expect(light(page)).toHaveAccessibleName('Backup: nothing to back up');
  expect(google.in('muz-core', 'backup')).toHaveLength(1);
  expect(google.in('muz-core', 'backup')[0]?.text).not.toContain('Hat');

  await page.getByRole('button', { name: /^All backups/ }).click();
  await expect(page.getByRole('heading', { name: 'From this device' })).toBeVisible();
  await expect(page.getByText(/^1 item · 1 KB · Same as this device now/)).toBeVisible();

  await backToList(page);
  await backToList(page);
  await addItem(page, 'Scarf', '5');
  await light(page).click();
  await openAll(page);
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
  await theirPassphrase(other).fill('the wrong words here');
  await other.getByRole('button', { name: 'Unlock and check' }).click();
  await expect(other.getByText('doesn’t open this backup')).toBeVisible();
  await theirPassphrase(other).fill(PASSPHRASE);
  await other.getByRole('button', { name: 'Unlock and check' }).click();
  await other.getByRole('button', { name: 'More about this backup' }).click();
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
  await goThroughGoogle(page, question.getByRole('button', { name: 'Reconnect Google Drive' }));
  await expect(page.getByRole('heading', { name: 'Items' })).toBeVisible();
  await page.clock.runFor(30_000);
  await expect(light(page)).toHaveAccessibleName('Backup: nothing to back up');
});

const PASS = { access_token: 'good-pass', expires_in: '3600' };
const goTo = (page: Page, address: string) => page.evaluate((next) => { location.hash = `#/${next}`; }, address);

test('reconnects by itself for a tapped backup, says why, and opens that one when it is back', async ({ page }) => {
  await page.clock.install();
  const google = createPretendGoogle();
  const visits = await pretend(page, google, [PASS]);
  await connect(page);
  await page.getByRole('button', { name: 'Back up now' }).click();
  await expect(backedUp(page)).toBeVisible();
  // The Backup screen would reconnect by itself.
  await goTo(page, '');
  await page.clock.fastForward('02:00:00');
  // As a tap on one in a list leaves the address.
  await page.evaluate((id) => {
    document.documentElement.dataset['before'] = 'yes';
    location.hash = `#/restore/${id}`;
  }, google.in('muz-core', 'backup')[0]?.id);
  await expect(page.getByRole('status').filter({ hasText: 'Your Google sign-in has run out' })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('notice.png') });
  await page.clock.runFor(3_000);
  await expect(page.locator('html:not([data-before]) main')).toBeVisible();
  await expect(page.getByRole('heading', { name: /^Backup from/ })).toBeVisible();
  expect(visits).toHaveLength(2);
  expect(visits[1]?.get('prompt')).toBe('none');
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('heading', { name: 'Items' })).toBeVisible();
});

test('has a button to reconnect on Restore when Google wants the user', async ({ page }) => {
  await page.clock.install();
  const google = createPretendGoogle();
  const visits = await pretend(page, google, [PASS, { error: 'interaction_required' }, PASS]);
  await connect(page);
  await page.getByRole('button', { name: 'Back up now' }).click();
  await expect(backedUp(page)).toBeVisible();
  await goTo(page, '');
  await page.clock.fastForward('02:00:00');
  await page.evaluate(() => { document.documentElement.dataset['before'] = 'yes'; });
  await goTo(page, 'restore/all');
  await page.clock.runFor(3_000);
  await expect(page.locator('html:not([data-before]) main')).toBeVisible();
  await expect(page.getByText('Reconnect to see your backups there.')).toBeVisible();
  await page.clock.runFor(60_000);
  expect(visits).toHaveLength(2);
  await goThroughGoogle(page, page.getByRole('button', { name: 'Reconnect Google Drive' }));
  await expect(page.getByRole('button', { name: /1 item/ })).toBeVisible();

  // One that another device makes meanwhile shows without a tap.
  const [mine] = google.in('muz-core', 'backup');
  if (!mine) throw new Error('No backup');
  google.put({ ...mine, id: 'from-another', appProperties: { ...mine.appProperties, deviceId: 'another', device: 'iPad' } });
  // Also after a time with no connection.
  google.fault = 'drop';
  await page.clock.runFor(31_000);
  await expect(page.getByRole('button', { name: 'Look again' })).toBeVisible();
  await expect(page.getByText('This list updates by itself')).toBeHidden();
  google.fault = null;
  await page.clock.runFor(121_000);
  await expect(page.getByRole('heading', { name: 'From other devices' })).toBeVisible();
  await expect(page.getByText('This list updates by itself')).toBeVisible();
});

test('says what went wrong, and the screens fit at 320 points', async ({ page }) => {
  const google = createPretendGoogle('a-rather-long-made-up-address-that-has-to-wrap-somewhere');
  await pretend(page, google);
  await connect(page);
  // The list of backups would otherwise meet the fault too, and say the same a second time.
  await expect(page.getByText('There’s no backup to go back to yet.')).toBeVisible();
  google.fault = { status: 403, body: 'storageQuotaExceeded' };
  await page.getByRole('button', { name: 'Back up now' }).click();
  await expect(page.getByText('Your Google Drive is full.')).toBeVisible();
  await expect(light(page)).toHaveAccessibleName('Backup: changes not backed up');
  google.fault = null;
  google.quota = { limit: '16106127360', usage: '16000000000' };
  google.put({ name: 'Last month', createdTime: '2025-12-31T00:00:00Z', appProperties: { app: 'muz-core', role: 'backup', device: 'other', kind: 'iPad' }, text: 'x' });
  await page.getByRole('button', { name: 'Back up now' }).click();
  await expect(page.getByText('Your Google Drive is nearly full.')).toBeVisible();
  await page.setViewportSize({ width: 320, height: 700 });
  for (const screen of ['backup', 'restore']) {
    await page.evaluate((name) => { location.hash = `#/${name}`; }, screen);
    await expect(page.getByRole('heading', { name: screen === 'backup' ? 'Backup' : 'Restore', exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), screen).toBeLessThanOrEqual(0);
  }
});

test('a backup locked with another passphrase asks for it where it can be seen, below a long list', async ({ page, browser }, { project }) => {
  const google = createPretendGoogle();
  const other = await (await browser.newContext({ ...project.use as BrowserContextOptions, serviceWorkers: 'block' })).newPage();
  await pretend(other, google);
  await connect(other, 'four quite different words');
  await other.getByRole('button', { name: 'Back up now' }).click();
  await expect(backedUp(other)).toBeVisible();
  await other.context().close();

  await pretend(page, google);
  await connect(page);
  await page.getByRole('button', { name: 'Back up now' }).click();
  await expect(backedUp(page)).toBeVisible();
  const own = google.in('muz-core', 'backup').find(({ appProperties }) => appProperties?.['device'] !== google.in('muz-core', 'backup')[0]?.appProperties?.['device']);
  for (let day = 10; day < 17; day += 1) google.put({ ...own, id: `old-${day}`, createdTime: `2026-11-${day}T00:00:00Z`, text: own?.text ?? '' });
  google.put({ name: 'Damaged', createdTime: '2025-10-01T00:00:00Z', appProperties: { app: 'muz-core', role: 'backup', device: 'third', kind: 'iPad' }, text: 'x' });

  await openAll(page);
  await expect(page.getByRole('heading', { name: 'From other devices' })).toBeVisible();
  const damaged = page.getByRole('button', { name: /iPad/ }).last();
  await damaged.click();
  await expect(damaged).toContainText('Nothing was changed.');
  await expect(damaged.getByText('Nothing was changed.')).toBeInViewport({ ratio: 1 });

  await page.getByRole('heading', { name: 'From other devices' }).locator('xpath=following-sibling::*[1]').getByRole('button').first().click();
  const box = theirPassphrase(page);
  await expect(page.getByRole('heading', { name: /^Backup from/ })).toBeInViewport();
  // A phone on its side shows which backup it is, and the rest by scrolling.
  if ((page.viewportSize()?.height ?? 0) > 600) {
    await expect(page.getByText('Why it asks:')).toBeInViewport();
    await expect(box).toBeInViewport();
  }
  await box.fill('four quite different words');
  await page.getByRole('button', { name: 'Unlock and check' }).click();
  await expect(page.getByText('It opens, and it’s complete')).toBeVisible();
  await expect(page.getByRole('heading', { name: /^Backup from/ })).toBeInViewport();
  await expect(page.getByRole('heading', { name: 'All backups', exact: true })).toBeInViewport();
});

test('the Backup screen shows the newest backup and two to go back to, opens one to look at, and comes back to it', async ({ page }) => {
  const google = createPretendGoogle();
  // Its clock starts long ago, and this is about how old each one is.
  google.skip(Date.now() - 30 * 60_000 - Date.parse('2026-01-02T00:00:00Z'));
  await pretend(page, google);
  await connect(page);
  await page.getByRole('button', { name: 'Back up now' }).click();
  await expect(backedUp(page)).toBeVisible();
  // Muz backed up, and then couldn't find it here.
  const newest = page.getByRole('button', { name: /Same as this device now/ });
  await expect(newest).toHaveCount(1);
  const [first] = google.in('muz-core', 'backup');
  if (!first) throw new Error('No backup');
  for (const days of [2, 5, 9]) google.put({ ...first, id: `old-${days}`, createdTime: new Date(Date.now() - days * 86_400_000).toISOString() });
  await backToList(page);
  await addItem(page, 'Scarf', '5');
  await light(page).click();
  await page.getByRole('button', { name: 'Back up now' }).click();
  await expect(backedUp(page)).toBeVisible();
  const rows = page.getByRole('button', { name: /1 item/ });
  await expect(rows).toHaveCount(2);
  await expect(newest).toContainText('2 items');
  await expect(rows.first()).toContainText('Before your last changes');
  await expect(rows.last()).toContainText('5 days ago');

  await rows.first().click();
  await expect(page.getByRole('heading', { name: 'If you restore this' })).toBeVisible();
  await expect(page.getByText('This replaces everything here now:')).toBeVisible();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('heading', { name: 'Everything is backed up' })).toBeVisible();

  // As it was left, once back from a screen that it opened.
  await openAll(page);
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Fewer options' })).toBeVisible();
});

test('in the demo, Backup says so, and a tap shows your own backups', async ({ page }) => {
  await pretend(page, createPretendGoogle());
  await connect(page);
  await page.getByRole('button', { name: 'Back up now' }).click();
  await expect(backedUp(page)).toBeVisible();
  await goTo(page, 'settings');
  await page.getByRole('button', { name: /demo/i }).click();
  for (const screen of ['restore', 'backup']) {
    await goTo(page, screen);
    await expect(page.getByText('You’re in the demo.')).toBeVisible();
    await expect(page.getByText('Your own data still backs up to Google Drive by itself.')).toBeVisible();
  }
  await page.getByRole('button', { name: 'Leave the demo' }).click();
  await expect(page.getByRole('button', { name: /Same as this device now/ })).toBeVisible();
});

test('the Backup screen reconnects by itself, and has a button when Google wants the user', async ({ page }) => {
  await page.clock.install();
  const google = createPretendGoogle();
  const visits = await pretend(page, google, [PASS, PASS, { error: 'interaction_required' }, PASS]);
  await connect(page);
  await page.getByRole('button', { name: 'Back up now' }).click();
  await expect(backedUp(page)).toBeVisible();
  for (const visit of [2, 3]) {
    await goTo(page, '');
    await page.clock.fastForward('02:00:00');
    await page.evaluate(() => { document.documentElement.dataset['before'] = 'yes'; });
    await goTo(page, 'backup');
    await page.clock.runFor(3_000);
    await expect(page.locator('html:not([data-before]) main')).toBeVisible();
    expect(visits).toHaveLength(visit);
    expect(page.url()).toMatch(/#\/backup$/);
    if (visit === 2) await expect(backedUp(page)).toBeVisible();
  }
  await expect(page.getByRole('main').getByRole('alert')).toHaveText('Backups to Google Drive have stopped. Google wants you to sign in again. Your data is safe on this device.');
  await goThroughGoogle(page, page.getByRole('button', { name: 'Reconnect Google Drive' }));
  await expect(page.getByRole('button', { name: 'Back up now' })).toBeVisible();
});
