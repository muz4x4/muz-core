import { expect, test, type BrowserContextOptions } from '@playwright/test';
import { createPretendGoogle } from '../src/core/drive/pretendGoogle';
import { connect, goThroughGoogle, pretend } from './googleSteps';
import { addItem, backToList, skipSetup } from './steps';

/** Two people with an account each, and a pretend Google. So this is no proof that the real one lets the file be picked. */
test.use({ serviceWorkers: 'block' });
const FRIEND = ['friend', 'made-up.test'].join('@');

test('a friend looks at the list, sees a change, and loses it once removed', async ({ page, browser }, { project }) => {
  const google = createPretendGoogle();
  const friend = { email: FRIEND, picked: new Set<string>() };
  google.others.set('friend-pass', friend);
  await pretend(page, google);
  await connect(page);
  await page.evaluate(() => { location.hash = '#/people'; });
  await page.getByLabel('Their Google account’s email').fill(FRIEND);
  await page.getByRole('button', { name: 'Let them look' }).click();
  await expect(page.getByRole('heading', { name: `Now send the link to ${FRIEND}` })).toBeVisible();
  const [view] = google.in('muz-core', 'view');
  // What Send the link gives, taken from where the app would put it.
  await page.evaluate(() => { Object.defineProperty(navigator, 'share', { value: (what: { text: string }) => { document.title = what.text; return Promise.resolve(); } }); });
  await page.getByRole('button', { name: 'Send the link' }).click();
  await expect.poll(() => page.title()).toContain('#/look/');
  const message = await page.title();

  const other = await (await browser.newContext({ ...project.use as BrowserContextOptions, serviceWorkers: 'block' })).newPage();
  const visits = await pretend(other, google, [{ access_token: 'friend-pass', expires_in: '3600' }]);
  await other.goto('./');
  await other.getByRole('button', { name: /^Look at someone’s data/ }).click();
  await other.getByLabel('Paste their link or message').fill(message);
  await other.getByRole('button', { name: 'Next' }).click();
  await goThroughGoogle(other, other.getByRole('button', { name: 'Sign in with Google' }));
  const choose = other.getByRole('button', { name: 'Choose the file' });
  await expect(choose).toBeVisible();
  friend.picked.add(view?.id ?? '');
  await goThroughGoogle(other, choose);
  expect(visits.at(-1)?.get('file_ids')).toBe(view?.id);

  const hat = other.getByRole('button', { name: /^Hat/ });
  await expect(hat).toBeVisible();
  await expect(other.getByText(/: view only$/)).toBeVisible();
  await expect(other.getByRole('button', { name: 'Add item' })).toHaveCount(0);
  await expect(other.getByRole('button', { name: /^Backup: / })).toHaveCount(0);
  await hat.click();
  await expect(other.getByRole('button', { name: 'Save', exact: true })).toHaveCount(0);
  await backToList(other);

  await page.evaluate(() => { location.hash = '#/'; });
  await addItem(page, 'Scarf', '12');
  await expect.poll(() => google.asked.filter((asked) => asked.startsWith('PATCH /upload')).length, { timeout: 15_000 }).toBeGreaterThan(0);
  await other.reload();
  await expect(other.getByRole('button', { name: /^Scarf/ })).toBeVisible();

  await page.evaluate(() => { location.hash = '#/people'; });
  await page.getByRole('button', { name: new RegExp(`^${FRIEND}`) }).click();
  await page.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(page.getByText('They can look')).toHaveCount(0);
  await other.clock.install();
  await other.reload();
  await expect(hat).toBeVisible();
  await expect(async () => {
    await other.clock.runFor(16_000);
    await expect(hat).toHaveCount(0, { timeout: 500 });
  }).toPass();
  await expect(other.getByText('You can’t look any more')).toBeVisible();
});

test('the sharing test runs from a link, where nothing is set up', async ({ page, browser }, { project }) => {
  const google = createPretendGoogle();
  const second = { email: FRIEND, picked: new Set<string>() };
  google.others.set('second-pass', second);
  await pretend(page, google);
  await connect(page);
  await page.evaluate(() => { location.hash = '#/sharing-test'; });
  await page.getByLabel('The second Google account’s email').fill(FRIEND);
  await page.getByRole('button', { name: 'Make the test files' }).click();
  await expect(page.getByText('File 1: Not changed yet')).toBeVisible();
  const ids = google.in('muz-core', 'test').map(({ id }) => id);

  const other = await (await browser.newContext({ ...project.use as BrowserContextOptions, serviceWorkers: 'block' })).newPage();
  const visits = await pretend(other, google, [{ access_token: 'second-pass', expires_in: '3600' }]);
  await other.goto(`./#/sharing-test/${ids.join('.')}`);
  await other.getByRole('button', { name: 'Sign in with Google' }).click();
  await other.getByRole('button', { name: 'Run the test' }).click();
  await other.getByRole('button', { name: 'Choose the files' }).click();
  await expect.poll(() => visits.at(-1)?.get('file_ids')).toBe(ids.join(','));
  expect(visits.at(-1)?.get('allow_multiple')).toBe('true');
  for (const id of ids) second.picked.add(id);
  await other.getByRole('button', { name: 'Run the test' }).click();
  await expect(other.getByRole('heading', { name: 'All as it should be' })).toBeVisible();
  await expect(other.getByText('File 2: refused')).toBeVisible();

  await page.getByRole('button', { name: 'Check', exact: true }).click();
  await expect(page.getByText(/File 1: Changed by the second account/)).toBeVisible();
  await page.screenshot({ path: 'test-results/first.png' });
  await other.screenshot({ path: 'test-results/second.png' });
});

test('Google’s file list gets what it needs, and goes back to the app', async ({ page }) => {
  // A stand-in for Google's own script. It only says that the page calls it as Google describes, and that the page's policy lets it in.
  await page.route('https://apis.google.com/js/api.js', (route) => route.fulfill({ contentType: 'text/javascript', body: `
    window.gapi = { load: (name, { callback }) => callback() };
    window.calls = [];
    const chain = (made) => new Proxy({}, { get: (_, name) => (...given) => { window.calls.push([name, ...given.filter((one) => typeof one !== 'object' && typeof one !== 'function')]); if (name === 'setCallback') window.done = given[0]; return name === 'build' ? { setVisible() {} } : made(); } });
    const made = () => chain(made);
    window.google = { picker: { ViewId: { DOCS: 'all' }, DocsViewMode: { LIST: 'list' }, Action: { PICKED: 'picked', CANCEL: 'cancel' }, DocsView: function () { return made(); }, PickerBuilder: function () { return made(); } } };
  ` }));
  await page.goto('./');
  await page.evaluate(() => sessionStorage.setItem('muz-core:pick', JSON.stringify({ token: 'good-pass', key: 'made-up', project: '123', file: 'file-1', code: `file-1.${'A'.repeat(43)}` })));
  await page.goto('pick-file.html');
  await expect(page.getByText('Tap the file, then Select.')).toBeVisible();
  const calls = await page.evaluate(() => (window as unknown as { calls: unknown[] }).calls);
  for (const call of [['setFileIds', 'file-1'], ['setOAuthToken', 'good-pass'], ['setDeveloperKey', 'made-up'], ['setAppId', '123']]) expect(calls).toContainEqual(call);
  expect(await page.evaluate(() => sessionStorage.getItem('muz-core:pick'))).toBeNull();
  await page.evaluate(() => (window as unknown as { done(what: object): void }).done({ action: 'picked' }));
  await expect(page).toHaveURL(/#\/look\/file-1\./);
  await expect(page.getByRole('heading', { name: 'Sign in to Google' })).toBeVisible();
});

test('someone with their own list goes back to it', async ({ page }) => {
  await page.goto('./');
  await skipSetup(page);
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: /^Look at someone’s data/ }).click();
  await page.getByLabel('Paste their link or message').fill('no link here');
  await page.getByRole('button', { name: 'Next' }).click();
  await expect(page.getByText(/There’s no link in that/)).toBeVisible();
});
