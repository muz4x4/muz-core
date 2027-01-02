import { expect, test, type Browser, type BrowserContextOptions, type Page, type Route } from '@playwright/test';
import { createPretendGoogle } from '../src/core/drive/pretendGoogle';
import { connect, goThroughGoogle, LOCKED_APP, pretend } from './googleSteps';
import { addItem, backToList, fromTheIcon, skipSetup } from './steps';

/** Two people with an account each, and a pretend Google. So this is no proof that the real one lets the file be picked. */
test.use({ baseURL: LOCKED_APP, serviceWorkers: 'block' });
/** A phone or tablet is told about the icon first. */
async function pastTheIcon(page: Page): Promise<void> {
  const first = page.getByRole('heading', { name: 'First, give Muz Core its own icon' });
  const next = page.getByRole('button', { name: /^(?:Carry on in this browser|They sent me a link|Sign in with Google)$/ }).first();
  await expect(next).toBeVisible();
  if (await first.isVisible()) await next.click();
}
const FRIEND = ['friend', 'made-up.test'].join('@');

test('a friend looks at the list, sees a change, and loses it once removed', async ({ page, browser }, { project }) => {
  const google = createPretendGoogle();
  const friend = { email: FRIEND, picked: new Set<string>() };
  google.others.set('friend-pass', friend);
  await pretend(page, google);
  await connect(page);
  await page.evaluate(() => { location.hash = '#/people'; });
  await page.getByLabel('Their Google account’s email').fill(FRIEND);
  await page.getByRole('button', { name: 'Invite' }).click();
  await expect(page.getByRole('heading', { name: `${FRIEND} can look now` })).toBeVisible();
  await expect(page.getByText('The copy they see isn’t locked with your passphrase.')).toBeVisible();
  const message = page.getByRole('group', { name: 'The message' });
  await expect(message).toContainText(`3. Sign in to Google as ${FRIEND}.`);
  await expect(message).toContainText('then the “Shared with me” tab, then the file with my name, then Insert.');
  // Messages on a real iPad opened empty, so sharing copies it as well.
  await page.evaluate(() => {
    const sent: string[] = [];
    Object.assign(window, { sent });
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: (text: string) => { sent.push(text); return Promise.resolve(); } } });
    Object.defineProperty(navigator, 'share', { value: ({ text }: { text: string }) => { sent.push(text); return Promise.resolve(); } });
  });
  const sent = () => page.evaluate(() => (window as unknown as { sent: string[] }).sent);
  await page.getByRole('button', { name: 'Copy the message' }).click();
  await expect(page.getByText(/^Now open Messages/)).toBeVisible();
  const shareIt = page.getByRole('button', { name: 'Choose an app to send it' });
  // The button is there only where the browser can share, so the card is opened afresh.
  await page.getByRole('button', { name: 'Show invitation' }).click();
  await shareIt.click();
  await expect(page.getByText(/^It’s copied too/)).toBeVisible();
  const [first, ...others] = await sent();
  expect(others).toEqual([first, first]);
  expect(first).toBe(await message.innerText());
  const [view] = google.in('muz-core', 'view');

  const other = await (await browser.newContext({ ...project.use as BrowserContextOptions, serviceWorkers: 'block', baseURL: LOCKED_APP })).newPage();
  const visits = await pretend(other, google, [{ access_token: 'friend-pass', expires_in: '3600' }]);
  await other.goto('./');
  await other.getByRole('button', { name: /^Look at someone’s data/ }).click();
  await pastTheIcon(other);
  await goThroughGoogle(other, other.getByRole('button', { name: 'Sign in with Google' }));
  const choose = other.getByRole('button', { name: 'Choose their data' });
  // Google opens on the user's own files, so without these steps the file seems to be missing.
  await expect(other.getByRole('listitem').filter({ hasText: 'Shared with me' })).toBeVisible();
  await expect(other.getByRole('listitem').filter({ hasText: 'Tap Insert. It may say Select.' })).toBeVisible();
  // The wrong account is easy to miss, so it is named before anything is chosen.
  await expect(other.getByText(`You’re signed in as ${FRIEND}.`)).toBeVisible();
  await other.getByRole('button', { name: 'No, use another Google account' }).click();
  await goThroughGoogle(other, other.getByRole('button', { name: 'Sign in with Google' }));
  expect(visits.at(-1)?.get('prompt')).toBe('select_account');
  await goThroughGoogle(other, choose);
  expect(visits.at(-1)?.get('mimetypes')).toBe('application/vnd.muz-core.shown');
  await expect(other.getByText(/^That didn’t give the app anyone’s data/)).toBeVisible();
  friend.picked.add(view?.id ?? '');
  await goThroughGoogle(other, other.getByRole('button', { name: 'It’s not there, so show every file' }));
  expect([visits.at(-1)?.has('mimetypes'), visits.at(-1)?.get('trigger_onepick')]).toEqual([false, 'true']);

  const hat = other.getByRole('button', { name: /^Hat/ });
  await expect(hat).toBeVisible();
  await expect(other.getByText('View only.')).toBeVisible();
  await expect(other.getByRole('button', { name: 'Add item' })).toHaveCount(0);
  await expect(other.getByRole('button', { name: /^Backup: / })).toHaveCount(0);
  // Their data has a sign of its own, in place of the user's.
  const sign = (state: string) => other.getByRole('button', { name: `Made-up Owner’s data: ${state}. Check now` });
  await expect(sign('up to date')).toBeVisible();
  const cutOff = (route: Route) => route.abort();
  await other.route('https://www.googleapis.com/**', cutOff);
  await sign('up to date').click();
  await expect(sign('checking…')).toBeVisible();
  await expect(sign('not connected')).toBeVisible();
  await other.unroute('https://www.googleapis.com/**', cutOff);
  await sign('not connected').click();
  await expect(sign('up to date')).toBeVisible();
  await hat.click();
  await expect(other.getByRole('button', { name: 'Save', exact: true })).toHaveCount(0);
  await backToList(other);

  await page.evaluate(() => { location.hash = '#/'; });
  await addItem(page, 'Scarf', '12');
  await expect.poll(() => google.asked.filter((asked) => asked.startsWith('PATCH /upload')).length, { timeout: 15_000 }).toBeGreaterThan(0);
  await other.reload();
  await expect(other.getByRole('button', { name: /^Scarf/ })).toBeVisible();

  await page.evaluate(() => { location.hash = '#/people'; });
  const person = page.getByRole('region', { name: FRIEND });
  await expect(person.getByText(/^Can look since/)).toBeVisible();
  await person.getByRole('button', { name: 'Block' }).click();
  await expect(person.getByText(/^Blocked since/)).toBeVisible();
  await other.clock.install();
  await other.reload();
  await expect(hat).toBeVisible();
  const ended = other.getByRole('alertdialog', { name: 'You can no longer look at Made-up Owner’s data' });
  await expect(async () => {
    await other.clock.runFor(16_000);
    await expect(ended).toBeVisible({ timeout: 500 });
  }).toPass();
  await expect(hat).toHaveCount(0);
  // It waits until it has been read.
  await other.reload();
  await ended.getByRole('button', { name: 'OK' }).click();
  await expect(ended).toHaveCount(0);

  await person.getByRole('button', { name: 'Let back in' }).click();
  await expect(page.getByRole('heading', { name: `${FRIEND} can look again` })).toBeVisible();
  await other.reload();
  await expect(other.getByRole('button', { name: 'My data' })).toBeVisible();
  await other.getByRole('button', { name: 'My data' }).click();
  await expect(other.getByRole('button', { name: /^Made-up Owner/ })).toContainText('View only, updated');
  await other.getByRole('button', { name: /^Made-up Owner/ }).click();
  await expect(other.getByRole('button', { name: /^Scarf/ })).toBeVisible();

  await person.getByRole('button', { name: 'Remove' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Remove' }).click();
  await expect(person).toHaveCount(0);
  expect(google.in('muz-core', 'view').map(({ id, viewers }) => [id, viewers])).toEqual([[view?.id, []]]);
});

test('what Google hasn’t heard of yet is shown, and carries on by itself', async ({ page }) => {
  await pretend(page, createPretendGoogle());
  await connect(page);
  await page.evaluate(() => { location.hash = '#/people'; });
  await page.getByLabel('Their Google account’s email').fill(FRIEND);
  await page.getByRole('button', { name: 'Invite' }).click();
  const person = page.getByRole('region', { name: FRIEND });
  await person.getByRole('button', { name: 'Block' }).click();
  await expect(person.getByText(/^Blocked since/)).toBeVisible();

  // The app is left before Google has answered, and opened again.
  const noAnswer = (route: Route) => route.abort();
  await page.route('https://www.googleapis.com/**', noAnswer);
  await person.getByRole('button', { name: 'Let back in' }).click();
  await expect(page.getByText('Still letting them in. They can’t look yet.')).toBeVisible();
  await page.reload();
  await expect(page.getByText('Still letting them in. They can’t look yet.')).toBeVisible();
  await page.unroute('https://www.googleapis.com/**', noAnswer);
  await expect(page.getByRole('heading', { name: `${FRIEND} can look again` })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText('Not finished yet')).toHaveCount(0);
  await expect(page.getByRole('group', { name: 'The message' })).toContainText('then my name');

  await page.route('https://www.googleapis.com/**', noAnswer);
  await person.getByRole('button', { name: 'Block' }).click();
  await expect(person.getByText('Not shut out yet, so they may still look')).toBeVisible();
  await page.evaluate(() => { location.hash = '#/'; });
  await expect(page.getByText(`${FRIEND} may still be able to look`)).toBeVisible();
  await page.unroute('https://www.googleapis.com/**', noAnswer);
  await expect(page.getByText(`${FRIEND} may still be able to look`)).toHaveCount(0, { timeout: 20_000 });
  await page.evaluate(() => { location.hash = '#/people'; });
  await expect(person.getByText(/^Blocked since/)).toBeVisible();
});

/** Somebody with a list of their own, who two people let in. Gives back the page, on the first one's list. */
async function lookingAtTwo(browser: Browser, page: Page, use: BrowserContextOptions) {
  const google = createPretendGoogle();
  const picked = new Set<string>();
  google.others.set('friend-pass', { email: FRIEND, picked });
  await pretend(page, google);
  await connect(page);
  await page.evaluate(() => { location.hash = '#/people'; });
  await page.getByLabel('Their Google account’s email').fill(FRIEND);
  await page.getByRole('button', { name: 'Invite' }).click();
  await page.getByRole('button', { name: 'They can’t find my file. Put a link in the message' }).click();
  const message = page.getByRole('group', { name: 'The message' });
  await expect(message).toContainText('#/look/');
  const code = decodeURIComponent((await message.innerText()).split('#/look/')[1] ?? '').trim();
  const [view] = google.in('muz-core', 'view');
  if (!view) throw new Error('No copy was made.');
  const second = google.put({ ...view, id: 'second', ownerName: 'Kim Made-up', ownerEmail: 'kim' });
  picked.add(view.id).add(second.id);

  const other = await (await browser.newContext({ ...use, serviceWorkers: 'block', baseURL: LOCKED_APP })).newPage();
  await pretend(other, google, [{ access_token: 'friend-pass', expires_in: '3600' }]);
  await other.goto('./');
  await skipSetup(other);
  await addItem(other, 'My own hat', '5');
  await expect(other.getByRole('region', { name: 'Whose data is open' })).toHaveCount(0);
  await other.evaluate((to) => { location.hash = `#/look/${encodeURIComponent(to)}`; }, `${second.id}.${code.split('.')[1]}`);
  await pastTheIcon(other);
  await goThroughGoogle(other, other.getByRole('button', { name: 'Sign in with Google' }));
  await expect(other.getByText('View only.')).toBeVisible();
  await other.evaluate((to) => { location.hash = `#/look/${encodeURIComponent(to)}`; }, code);
  const name = other.getByRole('region', { name: 'Whose data is open' }).getByRole('button').first();
  await expect(name).toHaveText('Made-up Owner');
  return { other, name };
}

test('somebody let in by two people swaps between them and their own, and reopens on the last', async ({ page, browser }, { project }) => {
  const { other, name } = await lookingAtTwo(browser, page, project.use as BrowserContextOptions);
  const mine = other.getByRole('button', { name: /^My own hat/ });
  const hat = other.getByRole('button', { name: /^Hat/ });
  await expect(hat).toBeVisible();
  await name.click();
  await expect(other.getByRole('button', { name: /^Made-up Owner.*✓?/ }).last()).toHaveAttribute('aria-current', 'true');
  await other.getByRole('button', { name: /^Kim Made-up/ }).click();
  await expect(name).toHaveText('Kim Made-up');
  await expect(hat).toBeVisible();

  // As when the app is closed, which is when a window's own notes go.
  await other.evaluate(() => sessionStorage.clear());
  await other.reload();
  await expect(name).toHaveText('Kim Made-up');
  await other.getByRole('button', { name: 'My data' }).click();
  await expect(name).toHaveText('My data');
  await expect(mine).toBeVisible();
  await expect(hat).toHaveCount(0);
  await other.evaluate(() => sessionStorage.clear());
  await other.reload();
  await expect(mine).toBeVisible();

  // What is typed and not saved is asked about first.
  await other.getByRole('button', { name: 'Add item' }).click();
  await other.getByLabel('Title', { exact: true }).pressSequentially('Half');
  await name.click();
  await other.getByRole('button', { name: /^Kim Made-up/ }).click();
  await expect(name).toHaveText('My data');
  await other.getByRole('alertdialog').getByRole('button', { name: 'Discard' }).click();
  await expect(name).toHaveText('Kim Made-up');

  // Taking one off leaves the other.
  await name.click();
  await other.getByRole('button', { name: 'Add or remove someone’s' }).click();
  await other.getByRole('button', { name: /^Kim Made-up kim/ }).click();
  await other.getByRole('button', { name: 'Stop looking' }).click();
  await other.getByRole('alertdialog').getByRole('button', { name: 'Stop looking' }).click();
  await expect(other.getByRole('button', { name: /^Made-up Owner/ })).toBeVisible();
  await expect(other.getByRole('button', { name: /^Kim Made-up/ })).toHaveCount(0);
  await expect(name).toHaveText('My data');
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
  await expect(page.getByText('Tap the file, then Select or Insert.')).toBeVisible();
  const calls = await page.evaluate(() => (window as unknown as { calls: unknown[] }).calls);
  for (const call of [['setFileIds', 'file-1'], ['setOAuthToken', 'good-pass'], ['setDeveloperKey', 'made-up'], ['setAppId', '123']]) expect(calls).toContainEqual(call);
  expect(await page.evaluate(() => sessionStorage.getItem('muz-core:pick'))).toBeNull();
  await page.evaluate(() => sessionStorage.setItem('muz-core:in-browser', 'yes'));
  const pick = (id: string) => page.evaluate((file) => (window as unknown as { done(what: object): void }).done({ action: 'picked', docs: [{ id: file }] }), id);
  await pick('file-2');
  await expect(page.getByText(/^That’s a different file/)).toBeVisible();
  await page.getByRole('button', { name: 'Choose again' }).click();
  await expect(page.getByText(/^That’s a different file/)).toHaveCount(0);
  await pick('file-1');
  await expect(page).toHaveURL(/#\/look\/file-1\./);
  await expect(page.getByRole('heading', { name: 'Sign in to Google' })).toBeVisible();

  // Without a link it can't know which file, so it asks for the app's own type.
  await page.evaluate(() => sessionStorage.setItem('muz-core:pick', JSON.stringify({ token: 'good-pass', key: 'made-up', project: '123', file: null, type: 'application/vnd.muz-core.shown', code: 'add' })));
  await page.goto('pick-file.html');
  await expect(page.getByText('Tap the file with their name, then Select or Insert.')).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { calls: unknown[] }).calls)).toContainEqual(['setMimeTypes', 'application/vnd.muz-core.shown']);
  await pick('file-3');
  await expect(page).toHaveURL(/#\/look\/add$/);
});

test('someone with their own list goes back to it', async ({ page }) => {
  await page.goto('./');
  await skipSetup(page);
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: /^Look at someone’s data/ }).click();
  await pastTheIcon(page);
  await page.getByRole('button', { name: 'They sent me a link' }).click();
  await page.getByLabel('Or paste their link or message here').fill('no link here');
  await page.getByRole('button', { name: 'Next' }).click();
  await expect(page.getByText(/There’s no link in that/)).toBeVisible();
});

test('an invitation is pasted with one tap', async ({ page }) => {
  const code = `file-1.${'A'.repeat(43)}`;
  await page.addInitScript((text) => Object.defineProperty(navigator, 'clipboard', { value: { readText: () => Promise.resolve(text) } }), `Look at my data: https://example.com/#/look/${code}`);
  await page.goto('./');
  await page.getByRole('button', { name: /^Look at someone’s data/ }).click();
  await pastTheIcon(page);
  await page.getByRole('button', { name: 'They sent me a link' }).click();
  await page.getByRole('button', { name: 'Paste the invitation' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in to Google' })).toBeVisible();
  expect(page.url()).toContain(code);
});

test('on a phone or tablet, somebody invited is told about the icon first, and can take a link there', async ({ page }, { project }) => {
  test.skip(!/iPhone|iPad/.test((project.use as BrowserContextOptions).userAgent ?? ''), 'The words differ elsewhere.');
  await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', { value: { writeText: (text: string) => { document.title = text; return Promise.resolve(); } } }));
  const code = `file-1.${'A'.repeat(43)}`;
  await page.goto(`./#/look/${code}`);
  await expect(page.getByText(/^Start from the new icon/)).toBeVisible();
  await expect(page.getByText(/^Tap Share\s*\. It may be/)).toBeVisible();
  await page.getByRole('button', { name: 'Copy the invitation' }).click();
  await expect.poll(() => page.title()).toContain(`#/look/${code}`);
  await page.getByRole('button', { name: 'Carry on in this browser' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in to Google' })).toBeVisible();

  // Anything else that would fill the browser and leave the icon empty. It was chosen for this window, so that goes first.
  await page.evaluate(() => sessionStorage.clear());
  await page.goto('about:blank');
  await page.goto('./#/');
  await page.getByRole('button', { name: /^Set up/ }).click();
  await expect(page.getByText(/^Start from the new icon/)).toBeVisible();
  await expect(page.getByRole('heading', { name: /^Have you used/ })).toHaveCount(0);
  // There is no way on from here, also with an address that leads past it.
  await expect(page.getByRole('button', { name: 'Skip this and carry on here' })).toHaveCount(0);
  await page.evaluate(() => { location.hash = '#/setup/drive'; });
  await expect(page.getByText(/from the icon to set up/)).toBeVisible();
  await fromTheIcon(page);
  await page.evaluate(() => { location.hash = '#/setup/start'; });
  await expect(page.getByText('Opened from your icon')).toBeVisible();
  await expect(page.getByRole('heading', { name: /^Have you used/ })).toBeVisible();
});
