const TRIES = 3;

export const liveAddress = (repoName: string): string => `https://muz4x4.github.io/${repoName}/version.json`;

type Get = (address: string, options?: RequestInit) => Promise<Response>;

/**
 * What is published now, or null before the first release. A missing page alone doesn't prove there has been none, so
 * GitHub's own list of releases to the site has to be empty too.
 */
export async function readLive(repoName: string, repository: string, token: string, get: Get = fetch, wait = 5_000): Promise<Record<string, unknown> | null> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      // GitHub keeps pages for up to 10 minutes, whatever follows the `?`. `check-live.ts` waits for that after each release.
      const response = await get(`${liveAddress(repoName)}?${Date.now()}`, { cache: 'no-store' });
      if (response.ok) return (await response.json()) as Record<string, unknown>;
      if (response.status === 404 && !(await hasBeenPublished(repository, token, get))) return null;
      throw new Error(`The live version.json gave ${response.status}.`);
    } catch (error) {
      if (attempt === TRIES) throw new Error('What is live couldn’t be read, so nothing was built.', { cause: error });
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }
}

async function hasBeenPublished(repository: string, token: string, get: Get): Promise<boolean> {
  const response = await get(`https://api.github.com/repos/${repository}/deployments?environment=github-pages&per_page=100`, { headers: { Authorization: `Bearer ${token}` } });
  if (!response.ok) throw new Error(`GitHub’s list of releases gave ${response.status}.`);
  for (const { statuses_url: address } of (await response.json()) as { statuses_url: string }[]) {
    const statuses = await get(address, { headers: { Authorization: `Bearer ${token}` } });
    if (!statuses.ok) throw new Error(`GitHub’s record of a release gave ${statuses.status}.`);
    // A release that never finished put nothing in anyone's hands.
    if (((await statuses.json()) as { state: string }[]).some(({ state }) => state === 'success' || state === 'inactive')) return true;
  }
  return false;
}
