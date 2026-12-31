import type { Page } from '@playwright/test';

/** Google's sign-in page, which says yes at once. */
export const pretendSignIn = async (page: Page): Promise<void> => void (await page.route('https://accounts.google.com/**', (route) => {
  const asked = new URL(route.request().url()).searchParams;
  const back = `${asked.get('redirect_uri')}#${new URLSearchParams({ state: asked.get('state') ?? '', scope: asked.get('scope') ?? '', access_token: 'good-pass', expires_in: '3600' })}`;
  return route.fulfill({ contentType: 'text/html', body: `<script>location.replace(${JSON.stringify(back)})</script>` });
}));
