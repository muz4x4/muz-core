import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { config } from '../src/app/config';
import { addItem, backToList, choosePassphrase, PASSPHRASE, pastTheIcon, readableIn, skipSetup } from './steps';

/** Fails a test if the page breaks its own security policy, asks another site for anything, or throws. */
const problems = new WeakMap<Page, string[]>();
test.beforeEach(async ({ page }) => {
  const found: string[] = [];
  problems.set(page, found);
  page.on('pageerror', (error) => found.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') found.push(message.text()); });
  page.on('request', (request) => { if (!/^(http:\/\/localhost|data:|blob:)/.test(request.url())) found.push(request.url()); });
});
test.afterEach(({ page }) => expect(problems.get(page)).toEqual([]));

const light = (page: Page) => page.getByRole('button', { name: /^Backup: / });

test('a new user sets up, makes a first backup through the share sheet, and the light turns green', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'standalone', { value: true });
    Object.defineProperty(navigator, 'canShare', { value: () => true });
    // The share sheet takes a while, and the app hears that it was covered and came back.
    Object.defineProperty(navigator, 'share', { value: async () => { await new Promise((done) => setTimeout(done, 500)); document.dispatchEvent(new Event('visibilitychange')); } });
  });
  await page.goto('./');
  await expect(page.getByText('This is a test app')).toBeVisible();
  await page.getByRole('button', { name: /^Set up/ }).click();
  // It is open from its own icon already, so that isn't asked for.
  await expect(page.getByRole('heading', { name: /^(Have you used Muz Core before\?|Set up your own data)$/ })).toBeVisible();
  if (config.encrypt) {
    await page.getByRole('button', { name: /^No, start new/ }).click();
    await choosePassphrase(page);
  }
  await page.getByRole('button', { name: /^(Not now|Keep data on this device only)$/ }).click();
  await addItem(page, 'Hat', '');
  await expect(light(page)).toHaveAccessibleName('Backup: changes not backed up');
  await light(page).click();
  await expect(page.getByRole('button', { name: 'Connect Google Drive' })).toBeVisible();
  await page.getByRole('button', { name: 'Back up to a file instead' }).click();
  await page.getByRole('button', { name: 'Yes, it saved' }).click();
  await expect(light(page)).toHaveAccessibleName('Backup: nothing to back up');
  // It stays where it can be seen, also for somebody who backs up to files.
  await expect(page.getByRole('button', { name: 'Connect Google Drive' })).toBeVisible();
  await backToList(page);
  await page.reload();
  await expect(page.getByRole('button', { name: /^Hat/ })).toBeVisible();
  await expect(light(page)).toHaveAccessibleName('Backup: nothing to back up');
  // Looking at an item, or typing without saving, isn't a change.
  await page.getByRole('button', { name: /^Hat/ }).click();
  await page.getByLabel('Amount').fill('5');
  await expect(page.getByText('Not saved yet.')).toBeVisible();
  await expect(light(page)).toHaveAccessibleName('Backup: nothing to back up');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(light(page)).toHaveAccessibleName('Backup: changes not backed up');
});

test('what was typed comes back after the app closes, and going back asks first', async ({ page }) => {
  await page.goto('./');
  await skipSetup(page);
  await addItem(page, 'Scarf', '1,234.5');
  await expect(page.getByRole('button', { name: /^Scarf.*1,234\.50/ })).toBeVisible();
  await page.getByRole('button', { name: 'Add item' }).click();
  const title = page.getByLabel('Title', { exact: true });
  await title.pressSequentially('Hat', { delay: 50 });
  // Nobody closes an app in the same instant as a key press, which can beat the write.
  await page.waitForTimeout(300);
  await page.goto('about:blank');
  await page.goto('./');
  await expect(title).toHaveValue('Hat');
  await expect(page.getByText('before the app closed')).toBeVisible();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await page.getByRole('button', { name: 'Discard' }).click();
  await expect(page.getByRole('button', { name: /^Hat/ })).toBeHidden();
  await page.getByRole('button', { name: /^Scarf/ }).click();
  await title.press('End');
  await title.pressSequentially('!');
  await page.evaluate(() => history.back());
  const question = page.getByRole('alertdialog');
  await question.getByRole('button', { name: 'Keep editing' }).click();
  await expect(title).toHaveValue('Scarf!');
  await page.evaluate(() => history.back());
  await question.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('button', { name: /^Scarf!/ })).toBeVisible();
  await expect(page).not.toHaveURL(/#\/item/);
});

test('selects several and deletes them, and undo brings them back', async ({ page }) => {
  await page.goto('./');
  await page.getByRole('button', { name: /^Try the demo/ }).click();
  await expect(light(page)).toBeHidden();
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  for (const title of ['Camping stove', 'Garden hose']) await page.getByRole('checkbox', { name: `Select ${title}` }).click();
  await expect(page.getByRole('heading', { name: '2 selected' })).toBeVisible();
  await page.getByRole('button', { name: 'Delete 2 items' }).click();
  // A wide screen has already said what will happen, beside the list.
  const question = page.getByRole('alertdialog', { name: 'Delete 2 items?' });
  if (await question.isVisible()) await question.getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByText('Garden hose')).toBeHidden();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByRole('button', { name: /^Garden hose/ })).toBeVisible();
  await page.getByRole('button', { name: 'Leave demo' }).click();
  await expect(page.getByText('Welcome to Muz Core')).toBeVisible();
});

/** From the first question of setup, whichever one the app starts with. */
async function toTheFile(page: Page): Promise<void> {
  if (!config.encrypt && config.drive) return page.getByRole('button', { name: 'Open a backup file instead' }).click();
  await page.getByRole('button', { name: /^Yes, get my data/ }).click();
  const inFile = page.getByRole('button', { name: /^In a backup file/ });
  if (config.drive) await inFile.click();
}

test('backs up to a file, and restores it over later changes', async ({ page }) => {
  // The share sheet can't be tested here, so the file is downloaded, as on a computer.
  await page.addInitScript(() => Object.defineProperty(navigator, 'canShare', { value: undefined }));
  await page.goto('./');
  await skipSetup(page);
  await addItem(page, 'Hat', '20');
  await light(page).click();
  if (config.encrypt) {
    await page.getByRole('button', { name: 'Back up to a file instead' }).click();
    await choosePassphrase(page);
  }
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Back up to a file instead' }).click();
  const file = await downloading;
  expect(file.suggestedFilename()).toMatch(/^muz-core-\d{4}-\d{2}-\d{2}-\d{4}\.backup$/);
  const question = page.getByRole('alertdialog', { name: 'Did it save?' });
  await expect(question).toContainText(file.suggestedFilename());
  await expect(light(page)).toHaveAccessibleName('Backup: changes not backed up');
  await question.getByRole('button', { name: 'Yes, it saved' }).click();
  await expect(light(page)).toHaveAccessibleName('Backup: nothing to back up');
  const text = readFileSync(await file.path(), 'utf8');
  if (config.encrypt) expect(readableIn(text)).not.toContain('"Hat"');
  else expect(readableIn(text)).toContain('"Hat"');

  await backToList(page);
  await addItem(page, 'Added later', '5');
  await light(page).click();
  await page.getByRole('button', { name: /^Restore a backup/ }).click();
  await page.getByLabel('Backup file').setInputFiles({ name: 'broken.backup', mimeType: 'application/octet-stream', buffer: Buffer.from(text.slice(0, 200)) });
  await expect(page.getByText('isn’t a complete backup')).toBeVisible();
  await page.getByLabel('Backup file').setInputFiles({ name: file.suggestedFilename(), mimeType: 'application/octet-stream', buffer: Buffer.from(text) });
  await expect(page.getByText('There are newer changes here.')).toBeVisible();
  await page.getByRole('button', { name: 'Replace everything' }).click();
  await expect(page.getByRole('button', { name: /^Hat/ })).toBeVisible();
  await expect(page.getByText('Added later')).toBeHidden();

  // A new device asks for the passphrase, if there is one.
  await page.evaluate(async () => { for (const { name = '' } of await indexedDB.databases()) indexedDB.deleteDatabase(name); });
  await page.reload();
  await page.getByRole('button', { name: /^Set up/ }).click();
  await pastTheIcon(page);
  await toTheFile(page);
  await page.getByLabel('Backup file').setInputFiles({ name: file.suggestedFilename(), mimeType: 'application/octet-stream', buffer: Buffer.from(text) });
  if (config.encrypt) {
    await page.getByLabel('Passphrase for this backup').fill(PASSPHRASE);
    await page.getByRole('button', { name: 'Unlock and check' }).click();
  }
  await page.getByRole('button', { name: 'Restore', exact: true }).click();
  await page.getByRole('button', { name: /^(Not now|Keep data on this device only|Finish)$/ }).click();
  await expect(page.getByRole('button', { name: /^Hat/ })).toBeVisible();
});

test('keeps every letter typed one key at a time, also in the middle of a word', async ({ page }) => {
  await page.goto('./');
  await skipSetup(page);
  await page.getByRole('button', { name: 'Add item' }).click();
  const title = page.getByLabel('Title', { exact: true });
  await expect(title).toHaveValue('');
  await title.click();
  await page.keyboard.type('the quick brown fox jumps');
  await expect(title).toHaveValue('the quick brown fox jumps');
  for (let step = 0; step < 6; step += 1) await page.keyboard.press('ArrowLeft');
  await page.keyboard.type('ily red', { delay: 20 });
  await expect(title).toHaveValue('the quick brown foxily red jumps');
  await page.getByLabel('Amount').click();
  await page.keyboard.type('1234.5');
  // The return key saves, as it does in any form.
  await page.keyboard.press('Enter');
  const row = page.getByRole('button', { name: /^the quick brown/ });
  await expect(row).toBeVisible();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(row).toBeHidden();
  await page.getByRole('button', { name: 'Redo' }).click();
  await expect(row).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: /^the quick brown foxily red jumps.*1,234\.50/ })).toBeVisible();
});

test('works offline once it has been opened', async ({ page, context, browserName }) => {
  test.skip(browserName === 'webkit', 'Playwright can’t take WebKit offline with a service worker.');
  await page.goto('./');
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  await page.reload();
  await context.setOffline(true);
  await page.reload();
  await skipSetup(page);
  await addItem(page, 'Offline', '1');
  await page.reload();
  await expect(page.getByRole('button', { name: /^Offline/ })).toBeVisible();
  problems.set(page, []);
});

test('help says where the data is, and has a way to every part', async ({ page }) => {
  await page.goto('./');
  await page.getByRole('button', { name: /^Try the demo/ }).click();
  await page.getByRole('button', { name: /^About/ }).click();
  await page.getByRole('navigation', { name: 'Help sections' }).getByRole('button', { name: 'Backups' }).click();
  await expect(page.getByText('Only a backup protects you')).toBeInViewport();
  await page.getByText('Licences of the software').click();
  await expect(page.getByText('EFF Short Wordlist')).toBeVisible();
  await page.getByRole('button', { name: 'Terms' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: '↑ Top' }).click();
  await expect(page.getByRole('heading', { name: 'Something’s wrong' })).toBeInViewport();
  await page.getByRole('button', { name: 'An update seems stuck' }).click();
  await expect(page.getByText('Never remove the app')).toBeVisible();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Help' })).toBeVisible();
});

test('nothing runs off the side, and the bar fits, at 320 points and up', async ({ page }) => {
  await page.goto('./');
  await skipSetup(page);
  await addItem(page, 'Something with a rather long name that has to wrap', '123456.78');
  const { height = 800, width = 320 } = page.viewportSize() ?? {};
  for (const size of [320, width]) {
    await page.setViewportSize({ width: size, height });
    for (const screen of ['', 'item/none', 'add/none', 'settings', 'help', 'setup', 'backup', 'restore', 'passphrase', 'test-version']) {
      await page.evaluate((name) => { location.hash = `#/${name}`; }, screen);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `${screen} at ${size}`).toBeLessThanOrEqual(0);
      const gear = await page.getByRole('button', { name: 'Settings', exact: true }).boundingBox();
      expect((gear?.x ?? 0) + (gear?.width ?? 0), `the gear on ${screen} at ${size}`).toBeLessThanOrEqual(size);
      expect(gear?.width).toBeGreaterThanOrEqual(44);
    }
  }
});

test('the top edge has what iOS needs to leave out its blur, and nobody sees or feels it', async ({ page }) => {
  await page.goto('./');
  const edge = page.locator('.top-edge');
  await expect(edge).toBeHidden();
  // No engine here can pretend to be on the Home Screen, so the rules for it are made to count everywhere.
  const found = await page.evaluate(() => [...document.styleSheets].flatMap((sheet) => [...sheet.cssRules])
    .filter((rule) => rule instanceof CSSMediaRule && rule.media.mediaText.includes('standalone'))
    .map((rule) => { (rule as CSSMediaRule).media.mediaText = 'all'; }).length);
  expect(found).toBeGreaterThan(0);
  await expect(edge).toBeVisible();
  const size = page.viewportSize();
  expect(await edge.boundingBox()).toEqual({ x: 0, y: 0, width: size?.width, height: 12 });
  await expect(edge).toHaveCSS('position', 'fixed');
  await expect(edge).toHaveCSS('background-color', 'rgb(21, 22, 28)');
  await expect(edge).toHaveCSS('background-clip', 'text');
  // The app still fills the screen, and no more.
  expect(await page.evaluate(() => document.getElementById('root')?.getBoundingClientRect().height)).toBe(size?.height);
  const isInFront = () => edge.evaluate((part) => {
    const under = document.elementFromPoint(innerWidth / 2, 4);
    part.style.pointerEvents = 'auto';
    const top = document.elementFromPoint(innerWidth / 2, 4);
    part.style.pointerEvents = '';
    return under !== part && top === part;
  });
  expect(await isInFront()).toBe(true);
  // Without opening the page again, which would put the rules back.
  await page.getByRole('button', { name: /^Try the demo/ }).click();
  await page.getByRole('button', { name: /^Version/ }).click();
  await expect(page.getByRole('alertdialog')).toBeVisible();
  expect(await isInFront()).toBe(true);
});

test('nothing sits under the clock or the bar at the bottom of a phone', async ({ page, browserName }, { project }) => {
  test.skip(browserName !== 'chromium', 'Only this engine can pretend to have a clock over the page.');
  test.skip(!project.name.includes('phone'), 'One size is enough.');
  const CLOCK = 59;
  const BOTTOM = 34;
  const devtools = await page.context().newCDPSession(page);
  await devtools.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: CLOCK, bottom: BOTTOM } });
  const height = page.viewportSize()?.height ?? 0;

  /** Looks at the top of the screen, and then at its end. */
  async function isClear(heading: string | RegExp): Promise<void> {
    await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible();
    const top = await page.evaluate(() => Math.min(...[...document.querySelectorAll('h1, button')].map((part) => part.getBoundingClientRect().top)));
    expect(top, `the top of ${heading}`).toBeGreaterThanOrEqual(CLOCK);
    const end = await page.evaluate(() => {
      const scroller = document.querySelector('main');
      if (!scroller) return Infinity;
      scroller.scrollTo(0, scroller.scrollHeight);
      return Math.max(...[...scroller.querySelectorAll('h1, button')].map((part) => part.getBoundingClientRect().bottom));
    });
    expect(end, `the end of ${heading}`).toBeLessThanOrEqual(height - BOTTOM);
  }

  await page.goto('./');
  await isClear(/^Welcome to/);
  await page.getByRole('button', { name: /^Set up/ }).click();
  await isClear('Setup');
  for (const [screen, heading] of [['settings', 'Settings'], ['help', 'Help'], ['backup', 'Backup'], ['restore', 'Restore'], ['passphrase', 'Choose a passphrase'], ['add/one', 'New item']] as const) {
    await page.goto(`./#/${screen}`);
    await isClear(heading);
  }
  await page.addInitScript(() => { IDBFactory.prototype.open = () => { throw new Error('No storage'); }; });
  await page.reload();
  await isClear('The app couldn’t start');
});
