// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createUpdates, reopenForSure, switchBeforeStart } from './updates';

class PretendWorker extends EventTarget {
  state = 'installing';
  postMessage = vi.fn();
}
class PretendRegistration extends EventTarget {
  installing: PretendWorker | null = null;
  waiting: PretendWorker | null = null;
  active: PretendWorker | null = null;
  update = vi.fn(async () => undefined);
  unregister = vi.fn(async () => true);
  /** A new version starts to download. */
  begin(): PretendWorker {
    this.installing = new PretendWorker();
    this.dispatchEvent(new Event('updatefound'));
    return this.installing;
  }
}

let registration: PretendRegistration;
let fetchVersion = vi.fn<(address: string) => Promise<Response>>();

/** Each pretend app listens to the page, which outlives it. Left there, it would act in the next test. */
let listening: Parameters<Document['addEventListener']>[] = [];
beforeEach(() => {
  const listen = document.addEventListener.bind(document);
  vi.spyOn(document, 'addEventListener').mockImplementation((...all: Parameters<Document['addEventListener']>) => { listening.push(all); listen(...all); });
  localStorage.clear();
  vi.useFakeTimers();
  reopen.mockClear();
  sessionStorage.clear();
  vi.stubEnv('PROD', true);
  registration = new PretendRegistration();
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: Object.assign(new EventTarget(), { controller: { postMessage: () => undefined }, register: async () => registration, getRegistration: async () => registration }) });
  fetchVersion = vi.fn(async () => new Response('{"version":"9.9.9"}'));
  vi.stubGlobal('fetch', fetchVersion);
});
afterEach(() => {
  for (const [type, listener] of listening) document.removeEventListener(type, listener);
  listening = [];
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, 'serviceWorker');
});

const reopen = vi.fn();
async function start(mayReopen = () => false) {
  const updates = createUpdates('demo-app', '1.0.0', mayReopen, reopen);
  await vi.advanceTimersByTimeAsync(0);
  return updates;
}
function finish(worker: PretendWorker): void {
  worker.state = 'installed';
  registration.installing = null;
  registration.waiting = worker;
}

it('is ready when the download ends, even if the version’s number never arrives', async () => {
  fetchVersion.mockImplementation(() => new Promise(() => undefined));
  const updates = await start();
  const worker = registration.begin();
  expect(updates.state.get()).toEqual({ stage: 'downloading', isSlow: false, hasReopened: false });
  finish(worker);
  worker.dispatchEvent(new Event('statechange'));
  expect(updates.state.get()).toEqual({ stage: 'ready', version: null, isOverdue: false, hasTried: false });
});

it('notices a download that ended while the device slept, when no event came', async () => {
  const updates = await start();
  finish(registration.begin());
  await vi.advanceTimersByTimeAsync(5_000);
  expect(updates.state.get()).toEqual({ stage: 'ready', version: '9.9.9', isOverdue: false, hasTried: false });
});

it('says when a download is slow', async () => {
  const updates = await start();
  registration.begin();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(updates.state.get()).toEqual({ stage: 'downloading', isSlow: true, hasReopened: false });
});

it('tries a failed download again a few times, and then waits for the next check', async () => {
  fetchVersion.mockImplementation(async () => new Response('{"version":"1.0.0"}'));
  const updates = await start();
  registration.update.mockClear();
  registration.update.mockImplementation(async () => {
    const worker = registration.begin();
    worker.state = 'redundant';
    registration.installing = null;
    worker.dispatchEvent(new Event('statechange'));
    return undefined;
  });
  await updates.check();
  expect(updates.state.get()).toEqual({ stage: 'current' });
  await vi.advanceTimersByTimeAsync(20 * 60_000);
  expect(registration.update).toHaveBeenCalledTimes(4);
});

it('leaves an old page within about a minute, if a newer version took over just as it opened and no event came', async () => {
  // The new version is in control already, so nothing is waiting or on its way.
  await start(() => true);
  await vi.advanceTimersByTimeAsync(62_000);
  expect(reopen).toHaveBeenCalledTimes(1);
});

it('says nothing and doesn’t reopen while the number is new but the files are old, and gets the version once it is out', async () => {
  const updates = await start(() => true);
  await vi.advanceTimersByTimeAsync(30_000);
  expect(updates.state.get()).toEqual({ stage: 'current' });
  registration.update.mockImplementation(async () => void registration.begin());
  await vi.advanceTimersByTimeAsync(35_000);
  expect(updates.state.get().stage).toBe('downloading');
  expect(reopen).not.toHaveBeenCalled();
});

it('after opening afresh, looks again 1, 5 and 10 minutes later before it says that it didn’t help', async () => {
  (await start()).reopen();
  // The page before is gone.
  vi.clearAllTimers();
  registration.update.mockClear();
  const updates = await start(() => true);
  await vi.advanceTimersByTimeAsync(9.9 * 60_000);
  expect(registration.update).toHaveBeenCalledTimes(3);
  expect(updates.state.get()).toEqual({ stage: 'current' });
  await vi.advanceTimersByTimeAsync(60_000);
  expect(updates.state.get()).toMatchObject({ stage: 'ready', isOverdue: true, hasTried: true });
});

it('keeps following a newer version when an older download is dropped for it', async () => {
  const updates = await start();
  const [older, newer] = [registration.begin(), registration.begin()];
  older.state = 'redundant';
  older.dispatchEvent(new Event('statechange'));
  expect(updates.state.get().stage).toBe('downloading');
  finish(newer);
  newer.dispatchEvent(new Event('statechange'));
  expect(updates.state.get().stage).toBe('ready');
});

it('is ready when the download turns out to have ended in some other way', async () => {
  const updates = await start();
  registration.begin().state = 'activated';
  registration.installing = null;
  await vi.advanceTimersByTimeAsync(5_000);
  expect(updates.state.get().stage).toBe('ready');
});

it('reopens the app when the new version never takes over, as an iPhone can lose touch with it', async () => {
  const updates = await start();
  finish(registration.begin());
  await vi.advanceTimersByTimeAsync(5_000);
  updates.switchNow();
  await vi.advanceTimersByTimeAsync(0);
  expect(registration.waiting?.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
  expect(reopen).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(3_000);
  expect(reopen).toHaveBeenCalledTimes(1);
});

it('reopens once when the new version takes over', async () => {
  const updates = await start();
  finish(registration.begin());
  await vi.advanceTimersByTimeAsync(5_000);
  updates.switchNow();
  await vi.advanceTimersByTimeAsync(0);
  navigator.serviceWorker.dispatchEvent(new Event('controllerchange'));
  await vi.advanceTimersByTimeAsync(60_000);
  expect(reopen).toHaveBeenCalledTimes(1);
});

it('reopens the app when a download goes nowhere, but only at a quiet moment', async () => {
  let isQuiet = false;
  await start(() => isQuiet);
  registration.begin();
  await vi.advanceTimersByTimeAsync(5 * 60_000);
  expect(reopen).not.toHaveBeenCalled();
  isQuiet = true;
  await vi.advanceTimersByTimeAsync(1_000);
  expect(reopen).toHaveBeenCalledTimes(1);
});

describe('when a newer version comes out while an older one waits', () => {
  const SKIP = { type: 'SKIP_WAITING' };
  async function startWaiting(mayReopen?: () => boolean) {
    const updates = await start(mayReopen);
    const older = registration.begin();
    finish(older);
    older.dispatchEvent(new Event('statechange'));
    // The next look finds a newer one, which starts to download.
    registration.update.mockImplementation(async () => void (registration.installing ?? registration.begin()));
    return { updates, older };
  }
  const end = (state: 'installed' | 'redundant') => {
    const worker = registration.installing as PretendWorker;
    if (state === 'installed') finish(worker);
    worker.state = state;
    registration.installing = null;
    worker.dispatchEvent(new Event('statechange'));
    return worker;
  };

  it('goes straight to the newer one', async () => {
    const { updates, older } = await startWaiting();
    updates.switchNow();
    await vi.advanceTimersByTimeAsync(5_000);
    const newer = end('installed');
    await vi.advanceTimersByTimeAsync(0);
    expect(newer.postMessage).toHaveBeenCalledWith(SKIP);
    expect(older.postMessage).not.toHaveBeenCalled();
  });

  it.each([
    ['the newer one is slow', 10_000, () => undefined],
    ['its download fails', 0, () => end('redundant')],
    ['the browser never answers', 3_000, () => undefined],
    ['there is no connection', 0, () => undefined],
  ])('switches to the one that waits if %s', async (why, wait, next) => {
    const { updates, older } = await startWaiting();
    if (why === 'the browser never answers') registration.update.mockImplementation(() => new Promise(() => undefined));
    if (why === 'there is no connection') registration.update.mockRejectedValue(new Error('Offline'));
    updates.switchNow();
    await vi.advanceTimersByTimeAsync(0);
    next();
    if (wait > 0) {
      await vi.advanceTimersByTimeAsync(wait - 1);
      expect(older.postMessage).not.toHaveBeenCalled();
    }
    await vi.advanceTimersByTimeAsync(1);
    expect(older.postMessage).toHaveBeenCalledWith(SKIP);
  });

  it('doesn’t cut in by itself on a user who begins something meanwhile, unless they then choose to update', async () => {
    let isFree = true;
    const { updates } = await startWaiting(() => isFree);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(updates.state.get().stage).toBe('downloading');
    isFree = false;
    const newer = end('installed');
    await vi.advanceTimersByTimeAsync(30_000);
    expect(newer.postMessage).not.toHaveBeenCalled();
    registration.update.mockImplementation(async () => undefined);
    updates.switchNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(newer.postMessage).toHaveBeenCalledWith(SKIP);
  });

  it('forgets that it was told once that came to nothing', async () => {
    const updates = await startStillCutOff();
    const online = fetchVersion.getMockImplementation() as () => Promise<Response>;
    fetchVersion.mockRejectedValue(new Error('Offline'));
    updates.switchNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(updates.state.get().stage).toBe('current');
    fetchVersion.mockImplementation(online);
    sessionStorage.clear();
    // The next version arrives, and while the app looks for a newer one the user begins something.
    let answer = () => {};
    registration.update.mockImplementation(() => new Promise((resolve) => { answer = () => resolve(undefined); }));
    isHeld = false;
    finish(registration.begin());
    const worker = registration.waiting as unknown as PretendWorker;
    worker.dispatchEvent(new Event('statechange'));
    await vi.advanceTimersByTimeAsync(1_000);
    isHeld = true;
    answer();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(worker.postMessage).not.toHaveBeenCalled();
  });

  it('goes ahead when told while it was already looking by itself', async () => {
    let isFree = true;
    const { updates } = await startWaiting(() => isFree);
    await vi.advanceTimersByTimeAsync(1_000);
    isFree = false;
    updates.switchNow();
    const newer = end('installed');
    await vi.advanceTimersByTimeAsync(0);
    expect(newer.postMessage).toHaveBeenCalledWith(SKIP);
  });

  it('doesn’t cut in by itself on a touch meanwhile', async () => {
    await startWaiting(() => true);
    await vi.advanceTimersByTimeAsync(1_000);
    window.dispatchEvent(new Event('pointerdown'));
    const newer = end('installed');
    registration.update.mockImplementation(async () => undefined);
    await vi.advanceTimersByTimeAsync(9_000);
    expect(newer.postMessage).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(3_000);
    expect(newer.postMessage).toHaveBeenCalledWith(SKIP);
  });
});

describe('when only the worker in use can see that the new version has arrived', () => {
  const ask = vi.fn((message: { type: string }, ports?: MessagePort[]) => ports?.[0]?.postMessage(message.type === 'IS_ANY_WAITING'));
  beforeEach(() => {
    ask.mockClear();
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
    Object.assign(navigator.serviceWorker, { controller: { postMessage: ask } });
  });
  const answered = () => new Promise((resolve) => setImmediate(() => setImmediate(resolve)));

  it('says it is ready, and switches through that worker', async () => {
    const updates = await start();
    registration.begin();
    await vi.advanceTimersByTimeAsync(5_000);
    await vi.waitFor(async () => { await answered(); expect(updates.state.get().stage).toBe('ready'); });
    updates.switchNow();
    expect(ask).toHaveBeenLastCalledWith({ type: 'PASS_ON_SKIP_WAITING' });
    expect(reopen).not.toHaveBeenCalled();
    // This page may miss the change too, so it opens afresh anyway.
    await vi.advanceTimersByTimeAsync(3_000);
    expect(reopen).toHaveBeenCalledTimes(1);
  });
});

it('says a new version is overdue when it has been ready for a minute, whatever holds it', async () => {
  const updates = await start(() => false);
  finish(registration.begin());
  await vi.advanceTimersByTimeAsync(5_000);
  expect(updates.state.get()).toEqual({ stage: 'ready', version: '9.9.9', isOverdue: false, hasTried: false });
  await vi.advanceTimersByTimeAsync(60_000);
  expect(updates.state.get()).toEqual({ stage: 'ready', version: '9.9.9', isOverdue: true, hasTried: false });
});

it('says at once that opening afresh did not help, when the same download is still going', async () => {
  await start(() => true);
  registration.begin();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(reopen).toHaveBeenCalledTimes(1);

  const updates = await start(() => true);
  expect(updates.state.get()).toEqual({ stage: 'downloading', isSlow: true, hasReopened: true });
  finish(registration.installing as PretendWorker);
  await vi.advanceTimersByTimeAsync(5_000);
  expect(updates.state.get().stage).toBe('ready');
});

it.each(['a stuck download', 'a stuck switch'])('does not keep reopening by itself for %s', async (problem) => {
  await start(() => true);
  const worker = registration.begin();
  if (problem === 'a stuck switch') finish(worker);
  await vi.advanceTimersByTimeAsync(2 * 60_000);
  expect(reopen).toHaveBeenCalledTimes(1);

  // The page has opened again, and it is still stuck.
  const updates = await start(() => true);
  await vi.advanceTimersByTimeAsync(5 * 60_000);
  expect(reopen).toHaveBeenCalledTimes(1);
  updates.reopen();
  expect(reopen).toHaveBeenCalledTimes(2);
});

it('switches to the next version without waiting, though an older version had to open the app afresh to get here', async () => {
  const older = createUpdates('demo-app', '0.9.0', () => false, reopen);
  await vi.advanceTimersByTimeAsync(0);
  older.reopen();
  await start(() => true);
  finish(registration.begin());
  await vi.advanceTimersByTimeAsync(6_000);
  expect(registration.waiting?.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
});

it('opens the page again if the first try never lands, and stops after a few', async () => {
  const reload = vi.fn();
  reopenForSure(reload);
  await vi.advanceTimersByTimeAsync(9_000);
  expect(reload).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(2_000);
  expect(reload).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(10 * 60_000);
  expect(reload).toHaveBeenCalledTimes(4);
});

it('gives up on a check that never answers', async () => {
  const updates = await start();
  registration.update.mockImplementation(() => new Promise(() => undefined));
  const done = vi.fn();
  void updates.check().then(done);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(done).toHaveBeenCalled();
});

it('opens the app even if the browser never says whether a version is waiting', async () => {
  Object.assign(navigator.serviceWorker, { getRegistration: () => new Promise(() => undefined) });
  const opened = vi.fn();
  void switchBeforeStart().then(opened);
  await vi.advanceTimersByTimeAsync(3_000);
  expect(opened).toHaveBeenCalledWith(false);
});

it.each(['finds nothing', 'never answers', 'fails'])('says a published version is ready when the browser %s, and opens afresh for it once', async (problem) => {
  registration.update.mockImplementation(() => (problem === 'never answers' ? new Promise(() => undefined) : problem === 'fails' ? Promise.reject(new Error('No')) : Promise.resolve(undefined)));
  const updates = await start(() => true);
  const result = updates.check();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(await result).toBe('found');
  expect(updates.state.get()).toEqual({ stage: 'ready', version: '9.9.9', isOverdue: false, hasTried: false });
  await vi.advanceTimersByTimeAsync(1_000);
  expect(reopen).toHaveBeenCalledTimes(1);

  // Opening afresh didn't help. It says so again, and leaves the next step to the user.
  const again = await start(() => true);
  await vi.advanceTimersByTimeAsync(60 * 60_000);
  expect(again.state.get()).toEqual({ stage: 'ready', version: '9.9.9', isOverdue: true, hasTried: true });
  expect(reopen).toHaveBeenCalledTimes(1);
  expect(registration.unregister).not.toHaveBeenCalled();
});

let isHeld = true;
async function startStillCutOff() {
  isHeld = true;
  (await start()).reopen();
  reopen.mockClear();
  const updates = await start(() => !isHeld);
  await updates.check();
  expect(updates.state.get().stage).toBe('ready');
  return updates;
}

/** The site has a newer version number and a page. The script that page asks for may be gone. */
function siteAnswers({ hasScript }: { hasScript: boolean }) {
  fetchVersion.mockImplementation(async (address: string) => {
    if (address.includes('version.json')) return Response.json({ version: '9.9.9' });
    if (address.includes('assets/')) return new Response('', { status: hasScript ? 200 : 404 });
    return new Response('<script type="module" crossorigin src="/muz-core/assets/index-a.js"></script>');
  });
}

it('lets go of the version it holds when opening afresh did not help and the user taps Update', async () => {
  const updates = await startStillCutOff();
  siteAnswers({ hasScript: true });
  updates.switchNow();
  await vi.advanceTimersByTimeAsync(0);
  expect(registration.unregister).toHaveBeenCalledTimes(1);
  expect(reopen).toHaveBeenCalledTimes(1);
});

it('keeps the version it holds while the site still gives the page of another version', async () => {
  const updates = await startStillCutOff();
  siteAnswers({ hasScript: false });
  updates.switchNow();
  await vi.advanceTimersByTimeAsync(0);
  expect(registration.unregister).not.toHaveBeenCalled();
});

it('keeps the version it holds while offline, because the app could not open without it', async () => {
  const updates = await startStillCutOff();
  fetchVersion.mockRejectedValue(new Error('Offline'));
  updates.switchNow();
  await vi.advanceTimersByTimeAsync(0);
  expect(registration.unregister).not.toHaveBeenCalled();
  expect(reopen).not.toHaveBeenCalled();
  expect(await updates.check()).toBe('failed');
});

it('looks again soon when the app’s address didn’t answer, and not for ever', async () => {
  const online = fetchVersion.getMockImplementation() as () => Promise<Response>;
  fetchVersion.mockRejectedValue(new Error('Offline'));
  registration.update.mockRejectedValue(new Error('Offline'));
  const updates = await start();
  fetchVersion.mockClear();
  await vi.advanceTimersByTimeAsync(20 * 60_000);
  expect(fetchVersion).toHaveBeenCalledTimes(3);
  document.dispatchEvent(new Event('visibilitychange'));
  await vi.advanceTimersByTimeAsync(80_000);
  expect(updates.history().filter(({ what }) => what.startsWith('No answer'))).toHaveLength(1);
  // Now in the middle of the longest wait. Coming back to the app starts again from the shortest.
  document.dispatchEvent(new Event('visibilitychange'));
  await vi.advanceTimersByTimeAsync(0);
  expect(updates.state.get()).toEqual({ stage: 'current' });
  fetchVersion.mockImplementation(online);
  registration.update.mockImplementation(async () => void registration.begin());
  await vi.advanceTimersByTimeAsync(10_000);
  expect(updates.state.get().stage).toBe('downloading');
});

it('tries again after a failed download even if the next try can’t be fetched, and not for ever', async () => {
  fetchVersion.mockImplementation(async () => new Response('{"version":"1.0.0"}'));
  const updates = await start();
  fetchVersion.mockImplementation(async () => new Response('{"version":"9.9.9"}'));
  const worker = registration.begin();
  worker.state = 'redundant';
  registration.installing = null;
  registration.update.mockRejectedValue(new Error('No answer'));
  worker.dispatchEvent(new Event('statechange'));
  registration.update.mockClear();
  await vi.advanceTimersByTimeAsync(25 * 60_000);
  // The download's own try, then three more.
  expect(registration.update).toHaveBeenCalledTimes(4);
  document.dispatchEvent(new Event('visibilitychange'));
  await vi.advanceTimersByTimeAsync(0);
  registration.update.mockImplementation(async () => void registration.begin());
  await vi.advanceTimersByTimeAsync(10_000);
  expect(updates.state.get().stage).toBe('downloading');
});

it('keeps the waits between downloads when one fails before the look that started it has ended', async () => {
  const startedAt = Date.now();
  const begun: number[] = [];
  registration.update.mockImplementation(async () => {
    begun.push(Math.round((Date.now() - startedAt) / 1_000));
    const worker = registration.begin();
    worker.state = 'redundant';
    registration.installing = null;
    worker.dispatchEvent(new Event('statechange'));
  });
  await start();
  await vi.advanceTimersByTimeAsync(300_000);
  expect(begun).toEqual([0, 10, 70]);
});

it('finds a download whose events were all missed', async () => {
  const updates = await start();
  finish(new PretendWorker());
  expect(await updates.check()).toBe('found');
  updates.switchNow();
  await vi.advanceTimersByTimeAsync(0);
  expect(registration.waiting?.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
});

it.each(['1.0.0', '0.10.0'])('says it is the newest when %s is published', async (published) => {
  fetchVersion.mockImplementation(async () => new Response(JSON.stringify({ version: published })));
  const updates = await start();
  expect(await updates.check()).toBe('newest');
  expect(updates.state.get()).toEqual({ stage: 'current' });
});

it('still finds a new version when the browser never answers as the app opens', async () => {
  Object.assign(navigator.serviceWorker, { register: () => new Promise(() => undefined) });
  const updates = await start();
  await vi.advanceTimersByTimeAsync(10_000);
  document.dispatchEvent(new Event('visibilitychange'));
  await vi.advanceTimersByTimeAsync(20_000);
  expect(updates.state.get()).toMatchObject({ stage: 'ready', version: '9.9.9' });
});

describe('on a new copy of the app that hasn’t been opened a second time', () => {
  beforeEach(() => void Object.assign(navigator.serviceWorker, { controller: null }));

  it('waits for the new version to arrive before it opens afresh', async () => {
    registration.active = new PretendWorker();
    const updates = await start(() => true);
    registration.update.mockImplementation(async () => void registration.begin());
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(30_000);
    expect(updates.state.get().stage).toBe('downloading');
    expect(reopen).not.toHaveBeenCalled();
    // Nothing is using the older version, so the new one goes straight in, with no wait.
    const worker = registration.installing as PretendWorker;
    worker.state = 'activating';
    registration.installing = null;
    worker.dispatchEvent(new Event('statechange'));
    await vi.advanceTimersByTimeAsync(1_000);
    expect(reopen).toHaveBeenCalledTimes(1);
  });

  it('doesn’t take the first version to be stored for a new one, unless it is newer than the page', async () => {
    fetchVersion.mockImplementation(async () => new Response('{"version":"1.0.0"}'));
    const updates = await start(() => true);
    registration.begin();
    expect(await updates.check()).toBe('newest');
    expect(updates.state.get()).toEqual({ stage: 'current' });
    fetchVersion.mockImplementation(async () => new Response('{"version":"9.9.9"}'));
    expect(await updates.check()).toBe('found');
    await vi.advanceTimersByTimeAsync(30_000);
    expect(updates.state.get().stage).toBe('downloading');
    expect(reopen).not.toHaveBeenCalled();
  });
});

it('switches without a long wait when opening afresh is what brought the new version, and tries that only once', async () => {
  const updates = await start(() => true);
  await updates.check();
  await vi.advanceTimersByTimeAsync(1_000);
  expect(reopen).toHaveBeenCalledTimes(1);

  // The page has opened again, and now the browser gets the new version.
  const again = await start(() => true);
  const worker = registration.begin();
  finish(worker);
  worker.dispatchEvent(new Event('statechange'));
  expect(again.state.get()).toMatchObject({ stage: 'ready', isOverdue: false, hasTried: false });
  await vi.advanceTimersByTimeAsync(5_000);
  expect(worker.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
  expect(reopen).toHaveBeenCalledTimes(2);

  const last = await start(() => true);
  await vi.advanceTimersByTimeAsync(5 * 60_000);
  expect(last.state.get()).toMatchObject({ stage: 'ready', isOverdue: true, hasTried: true });
  expect(reopen).toHaveBeenCalledTimes(2);
});

it('doesn’t count the time asleep as time that the new version was held up', async () => {
  const updates = await start(() => false);
  finish(registration.begin());
  await vi.advanceTimersByTimeAsync(5_000);
  await vi.advanceTimersByTimeAsync(10 * 60_000);
  expect(updates.state.get()).toMatchObject({ isOverdue: true });
  document.dispatchEvent(new Event('visibilitychange'));
  expect(updates.state.get()).toMatchObject({ isOverdue: false });
});

it('keeps a short history, also after opening afresh, and survives a damaged one', async () => {
  fetchVersion.mockImplementation(async () => new Response('{"version":"1.0.0"}'));
  const updates = await start(() => true);
  finish(registration.begin());
  await vi.advanceTimersByTimeAsync(10_000);
  expect((await start()).history().map(({ what }) => what)).toEqual(['Opened version 1.0.0', 'Getting a new version', 'A new version is ready', 'Switching to the new version', 'Opening the app afresh', 'Opened version 1.0.0', 'A new version is ready']);
  for (let count = 0; count < 60; count += 1) updates.reopen();
  expect(updates.history()).toHaveLength(40);
  localStorage.setItem('demo-app:update-history', '{broken');
  expect(updates.history()).toEqual([]);
});
