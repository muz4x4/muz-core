import { expect, type Locator, type Page } from '@playwright/test';
import type { PretendGoogle } from '../src/core/drive/pretendGoogle';
import { addItem, choosePassphrase, PASSPHRASE, skipSetup } from './steps';

/** Steps for a pretend Google, which several tests share. */
/** Muz Core built with a passphrase, as most apps with private data have. */
export const LOCKED_APP = 'http://localhost:4174/muz-core/';
const HEADERS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' };
/** `answers` is what the sign-in page says each time, in order. The last one stays. */
export async function pretend(page: Page, google: PretendGoogle, answers: Record<string, string>[] = [{ access_token: 'good-pass', expires_in: '3600' }]) {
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
export const light = (page: Page) => page.getByRole('button', { name: /^Backup: / });

/**
 * Taps a button that goes to Google and straight back, and waits for the page that comes after. The screen before looks
 * the same, and moving the clock on while the page is leaving can wait for good in Safari's engine.
 */
export async function goThroughGoogle(page: Page, button: Locator): Promise<void> {
  await page.evaluate(() => { document.documentElement.dataset['before'] = 'yes'; });
  await button.click();
  await expect(page.locator('html:not([data-before]) main')).toBeVisible();
}

export async function connect(page: Page, passphrase = PASSPHRASE): Promise<void> {
  await page.goto('./');
  await skipSetup(page);
  await addItem(page, 'Hat', '20');
  await light(page).click();
  await page.getByRole('button', { name: 'Set up Google Drive' }).click();
  await choosePassphrase(page, passphrase);
  await goThroughGoogle(page, page.getByRole('button', { name: 'Connect Google Drive' }));
  await expect(page.getByRole('heading', { name: 'Restore', exact: true })).toBeVisible();
}
export const moreOptions = (page: Page) => page.getByRole('button', { name: 'More options' }).click();
