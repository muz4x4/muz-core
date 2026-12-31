import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { addItem, backToList, choosePassphrase, PASSPHRASE, skipSetup } from './steps';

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

test('a new user sets up, adds an item, and it is there when the app opens again', async ({ page }) => {
  await page.goto('./');
  await expect(page.getByText('This is a test app')).toBeVisible();
  await page.getByRole('button', { name: /^Set up/ }).click();
  await page.getByRole('button', { name: 'Skip this and carry on here' }).click();
  await page.getByLabel('Title', { exact: true }).fill('Hat');
  await page.getByRole('button', { name: 'Add and go on' }).click();
  await choosePassphrase(page);
  await expect(page.getByRole('heading', { name: 'Make your first backup' })).toBeVisible();
  await page.getByRole('button', { name: 'Skip', exact: true }).click();
  await addItem(page, 'Scarf', '1,234.5');
  await page.reload();
  await expect(page.getByRole('button', { name: /^Hat/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Scarf.*1,234\.50/ })).toBeVisible();
  await expect(light(page)).toHaveAccessibleName('Backup: changes not backed up');
});

test('as an installed app, setup starts at its second step', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }));
  await page.goto('./');
  await page.getByRole('button', { name: /^Set up/ }).click();
  await expect(page.getByRole('heading', { name: 'Setup, step 1 of 3' })).toBeVisible();
  await expect(page.getByText('this step is done')).toBeVisible();
  await page.getByRole('button', { name: 'Next' }).click();
  await expect(page.getByRole('heading', { name: 'Setup, step 2 of 3' })).toBeVisible();
  await expect(page.getByLabel('Title', { exact: true })).toBeVisible();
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

test('backs up to a file, and restores it over later changes', async ({ page }) => {
  // The share sheet can't be tested here, so the file is downloaded, as on a computer.
  await page.addInitScript(() => Object.defineProperty(navigator, 'canShare', { value: undefined }));
  await page.goto('./');
  await skipSetup(page);
  await addItem(page, 'Hat', '20');
  await light(page).click();
  await page.getByRole('button', { name: 'Choose a passphrase first' }).click();
  await choosePassphrase(page);
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Back up to a file' }).click();
  const file = await downloading;
  expect(file.suggestedFilename()).toMatch(/^muz-core-\d{4}-\d{2}-\d{2}-\d{4}\.backup$/);
  const question = page.getByRole('alertdialog', { name: 'Did it save?' });
  await expect(question).toContainText(file.suggestedFilename());
  await expect(light(page)).toHaveAccessibleName('Backup: changes not backed up');
  await question.getByRole('button', { name: 'Yes, it saved' }).click();
  await expect(light(page)).toHaveAccessibleName('Backup: nothing to back up');
  const text = readFileSync(await file.path(), 'utf8');
  expect(text).not.toContain('Hat');

  await backToList(page);
  await addItem(page, 'Added later', '5');
  await light(page).click();
  await page.getByRole('button', { name: /^Restore/ }).click();
  await page.getByLabel('Backup file').setInputFiles({ name: 'broken.backup', mimeType: 'application/octet-stream', buffer: Buffer.from(text.slice(0, 200)) });
  await expect(page.getByText('isn’t a complete backup')).toBeVisible();
  await page.getByLabel('Backup file').setInputFiles({ name: file.suggestedFilename(), mimeType: 'application/octet-stream', buffer: Buffer.from(text) });
  await expect(page.getByText('There are newer changes here.')).toBeVisible();
  await page.getByRole('button', { name: 'Replace everything' }).click();
  await expect(page.getByRole('button', { name: /^Hat/ })).toBeVisible();
  await expect(page.getByText('Added later')).toBeHidden();

  // A new device asks for the passphrase.
  await page.evaluate(async () => { for (const { name = '' } of await indexedDB.databases()) indexedDB.deleteDatabase(name); });
  await page.reload();
  await page.getByRole('button', { name: /^Restore/ }).click();
  await page.getByLabel('Backup file').setInputFiles({ name: file.suggestedFilename(), mimeType: 'application/octet-stream', buffer: Buffer.from(text) });
  await page.getByLabel('Passphrase for this backup').fill(PASSPHRASE);
  await page.getByRole('button', { name: 'Unlock and check' }).click();
  await page.getByRole('button', { name: 'Restore', exact: true }).click();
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
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByLabel('Amount')).toHaveValue('0.00');
  await page.getByRole('button', { name: 'Redo' }).click();
  await expect(page.getByLabel('Amount')).toHaveValue('1,234.50');
  await backToList(page);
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
  await page.getByRole('navigation', { name: 'Help sections' }).getByRole('button', { name: 'Your data' }).click();
  await expect(page.getByText('kept on this device only')).toBeInViewport();
  await page.getByText('Licences of the software').click();
  await expect(page.getByText('EFF Short Wordlist')).toBeVisible();
  await page.getByRole('button', { name: 'Terms' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: '☰ Menu' }).click();
  await expect(page.getByRole('navigation', { name: 'Help sections' })).toBeInViewport();
});

test('nothing runs off the side, and the bar fits, at 320 points and up', async ({ page }) => {
  await page.goto('./');
  await skipSetup(page);
  await addItem(page, 'Something with a rather long name that has to wrap', '123456.78');
  const { height = 800, width = 320 } = page.viewportSize() ?? {};
  for (const size of [320, width]) {
    await page.setViewportSize({ width: size, height });
    for (const screen of ['', 'item/none', 'settings', 'help', 'setup', 'backup', 'restore', 'passphrase', 'test-version']) {
      await page.evaluate((name) => { location.hash = `#/${name}`; }, screen);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `${screen} at ${size}`).toBeLessThanOrEqual(0);
      const gear = await page.getByRole('button', { name: 'Settings', exact: true }).boundingBox();
      expect((gear?.x ?? 0) + (gear?.width ?? 0), `the gear on ${screen} at ${size}`).toBeLessThanOrEqual(size);
      expect(gear?.width).toBeGreaterThanOrEqual(44);
    }
  }
});
