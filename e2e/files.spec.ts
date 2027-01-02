import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, test, type BrowserContextOptions, type Page } from '@playwright/test';
import { createPretendGoogle } from '../src/core/drive/pretendGoogle';
import { pretendSignIn } from './pretendSignIn';
import { LOCKED_APP } from './googleSteps';
import { serveGoogle } from './pretendServer';
import { addItem, choosePassphrase, PASSPHRASE, skipSetup, openRestore } from './steps';

test.use({ baseURL: LOCKED_APP, serviceWorkers: 'block', bypassCSP: true });

const goTo = (page: Page, screen: string) => page.evaluate((name) => { location.hash = `#/${name}`; }, screen);

test('attaches a file, sends it in parts, and another device gets it back', async ({ page, browser }, { project }) => {
  const google = createPretendGoogle();
  const server = await serveGoogle(google);
  await Promise.all([server.use(page), pretendSignIn(page)]);
  await page.goto('./');
  await skipSetup(page);
  await addItem(page, 'Hat', '20');
  await page.getByRole('button', { name: /^Hat/ }).click();
  const contents = randomBytes(9 * 1024 * 1024);
  await page.getByLabel('File to attach').setInputFiles({ name: 'Kettle manual.pdf', mimeType: 'application/pdf', buffer: contents });
  await expect(page.getByText('Attached file, 9 MB')).toBeVisible();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Save', exact: true, disabled: false })).toHaveCount(0);
  // While it is still being saved, the app keeps the user there.
  await expect(async () => {
    await goTo(page, 'backup');
    await page.getByRole('button', { name: 'Set up Google Drive' }).click({ timeout: 1_000 });
  }).toPass();
  await choosePassphrase(page);
  await page.getByRole('button', { name: 'Connect Google Drive' }).click();
  await page.getByRole('button', { name: 'Back up now' }).click();
  await expect(page.getByText('in Google Drive. New changes go there by themselves.')).toBeVisible({ timeout: 20_000 });
  expect(google.in('muz-core', 'file').map(({ bytes }) => bytes.length)).toEqual([contents.length + 3 * 16]);
  expect(google.sessions.size).toBe(1);

  const other = await (await browser.newContext({ ...project.use as BrowserContextOptions, serviceWorkers: 'block', bypassCSP: true, baseURL: LOCKED_APP })).newPage();
  await Promise.all([server.use(other), pretendSignIn(other)]);
  await other.goto('./');
  await openRestore(other);
  await other.getByRole('button', { name: 'Look in Google Drive' }).click();
  await other.getByRole('button', { name: /1 attached file · 9 MB/ }).first().click();
  await other.getByLabel(/^The passphrase .* used then$/).fill(PASSPHRASE);
  await other.getByRole('button', { name: 'Unlock and check' }).click();
  await expect(other.getByText('1 attached file, 9 MB, to download.')).toBeVisible();
  await other.getByRole('button', { name: 'Restore', exact: true }).click();
  await other.getByRole('button', { name: /^Hat/ }).click();
  const open = async () => {
    const saving = other.waitForEvent('download', { timeout: 3_000 });
    await other.getByRole('button', { name: /^Kettle manual/ }).click();
    return saving;
  };
  // Tapped too early, it says so, and wants another tap.
  const file = await open().catch(async () => {
    await expect(other.getByText('It’s ready. Tap it again to open it.')).toBeVisible();
    return open();
  });
  expect(file.suggestedFilename()).toBe('Kettle manual.pdf');
  expect(readFileSync(await file.path()).equals(contents)).toBe(true);

  // As on a device that got the item by syncing: the file isn't here yet, which is no fault, and a tap gets it.
  await other.evaluate(() => new Promise<void>((done, fail) => {
    const opening = indexedDB.open('muz-core-files');
    opening.onerror = () => fail(new Error('Not opened'));
    opening.onsuccess = () => {
      const database = opening.result;
      const names = [...database.objectStoreNames];
      const clearing = database.transaction(names, 'readwrite');
      for (const name of names) clearing.objectStore(name).clear();
      clearing.oncomplete = () => { database.close(); done(); };
    };
  }));
  await other.evaluate(() => { location.hash = '#/'; });
  await other.reload();
  await other.getByRole('button', { name: /^Hat/ }).click();
  await expect(other.getByText('Not on this device yet, 9 MB')).toBeVisible();
  await other.getByRole('button', { name: /^Kettle manual/ }).click();
  await expect(other.getByText('It’s ready. Tap it again to open it.')).toBeVisible({ timeout: 20_000 });
  await expect(other.getByText('Attached file, 9 MB')).toBeVisible();
  expect(readFileSync(await (await open()).path()).equals(contents)).toBe(true);
  await other.context().close();
  server.close();
});
