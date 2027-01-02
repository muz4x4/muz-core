import { expect, test, type BrowserContextOptions, type Page } from '@playwright/test';
import { createPretendGoogle } from '../src/core/drive/pretendGoogle';
import { goThroughGoogle, pretend } from './googleSteps';
import { addItem, pastTheIcon } from './steps';

/** A private link for each person, as Muz Core itself has it. A pretend Google, so this is no proof of the real one. */
test.use({ serviceWorkers: 'block' });

/** Catches what goes to another app. */
const catchLinks = (page: Page) => page.addInitScript(() => {
  const sent: string[] = [];
  Object.assign(window, { sent });
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: (text: string) => { sent.push(text); return Promise.resolve(); }, readText: () => Promise.resolve((window as unknown as { toPaste: string }).toPaste) } });
  Object.defineProperty(navigator, 'share', { value: ({ url }: { url: string }) => { sent.push(url); return Promise.resolve(); } });
});

test('a person gets a link, looks without signing in, is blocked, and is let back in', async ({ page, browser }, { project }) => {
  const google = createPretendGoogle();
  await pretend(page, google);
  await catchLinks(page);
  await page.goto('./');
  await page.getByRole('button', { name: /^Set up my own data/ }).click();
  await pastTheIcon(page);
  await goThroughGoogle(page, page.getByRole('button', { name: 'Continue with Google' }));
  await page.getByRole('button', { name: 'Go to my data' }).click();
  await addItem(page, 'Hat', '20');
  await page.evaluate(() => { location.hash = '#/people'; });
  const step = page.getByRole('list', { name: 'Steps' }).locator('[aria-current]');
  await expect(step).toHaveText('Name');
  await page.getByLabel('Their name').fill('Sam');
  await page.getByRole('button', { name: 'Make their link' }).click();
  await expect(page.getByRole('heading', { name: 'Send Sam their link' })).toBeVisible();
  await expect(step).toHaveText('Send');
  await page.getByRole('button', { name: 'Send Sam’s link' }).click();
  await expect(page.getByRole('heading', { name: 'Sam can look now' })).toBeVisible();
  await expect(step).toHaveText('Done');
  const [link = '', shared] = await page.evaluate(() => (window as unknown as { sent: string[] }).sent);
  expect(shared).toBe(link);
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page.getByRole('button', { name: /^Sam Can look since/ })).toBeVisible();

  const other = await (await browser.newContext({ ...project.use as BrowserContextOptions, serviceWorkers: 'block' })).newPage();
  const visits = await pretend(other, google);
  await catchLinks(other);
  await other.clock.install();
  await other.goto(link);
  const hat = other.getByRole('button', { name: /^Hat/ });
  await expect(hat).toBeVisible();
  await expect(other.getByText('View only.')).toBeVisible();
  await expect(other.getByRole('button', { name: 'Add item' })).toHaveCount(0);
  await expect(other.getByRole('button', { name: 'Made-up Owner’s data: up to date. Check now' })).toBeVisible();
  // On a phone or tablet, the icon is for afterwards, and the link goes along. A computer keeps the data in its browser.
  const addIcon = other.getByRole('button', { name: 'Add an icon' });
  if (project.use.isMobile) {
    await addIcon.click();
    await other.getByRole('button', { name: 'Copy the link' }).click();
    expect(await other.evaluate(() => (window as unknown as { sent: string[] }).sent)).toEqual([link]);
    await other.getByRole('button', { name: 'Not now' }).click();
  } else await expect(addIcon).toHaveCount(0);

  await page.getByRole('button', { name: /^Sam Can look/ }).click();
  await page.getByRole('button', { name: 'Block' }).click();
  await expect(page.getByText(/^Blocked since/)).toBeVisible();
  await other.clock.runFor(40_000);
  await expect(other.getByRole('alertdialog', { name: 'You can no longer look at Made-up Owner’s data' })).toBeVisible();
  await expect(hat).toHaveCount(0);
  await other.getByRole('button', { name: 'OK', exact: true }).click();

  await page.getByRole('button', { name: 'Let back in' }).click();
  await expect(page.getByText(/^Can look since/)).toBeVisible();
  await other.clock.runFor(70_000);
  await other.getByRole('button', { name: 'Look at Made-up Owner’s data' }).click();
  await expect(hat).toBeVisible();
  expect(visits).toHaveLength(0);

  await page.getByRole('button', { name: 'Remove' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Remove' }).click();
  await expect(page.getByRole('heading', { name: 'Let someone look at your data' })).toBeVisible();
  await other.context().close();

  // The icon starts with nothing, so the link is pasted there.
  const gone = await (await browser.newContext({ ...project.use as BrowserContextOptions, serviceWorkers: 'block' })).newPage();
  await pretend(gone, google);
  await catchLinks(gone);
  await gone.goto('./');
  await gone.getByRole('button', { name: /^Look at someone’s data/ }).click();
  await gone.evaluate((text) => { Object.assign(window, { toPaste: text }); }, `Hi ${link}`);
  await gone.getByRole('button', { name: 'Paste the link' }).click();
  await expect(gone.getByText(/^That link doesn’t work any more/)).toBeVisible();
  await gone.context().close();
});
