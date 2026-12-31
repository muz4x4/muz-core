/**
 * Loaded before the app, so that a page that can't start is never left blank. It uses nothing of the app's, because the
 * app is what is missing. Its name never changes, so a page of any version finds it. Saved data is never touched.
 */
(() => {
  const base = new URL('.', document.currentScript.src);
  const TRIED = `${base.pathname}:start-repaired`;
  /** The app speaks up by itself after 10 seconds, if it is running. */
  const SHOW_AFTER = 12_000;
  const ANSWER_WITHIN = 10_000;
  const isBlank = () => !document.getElementById('root')?.hasChildNodes();
  const within = (work) => Promise.race([work, new Promise((_, fail) => { setTimeout(() => fail(new Error('No answer')), ANSWER_WITHIN); })]);

  /**
   * True if the app's address gives a page and that page's script. The stored files answer for the usual address, also
   * offline, so this adds something they don't know.
   */
  async function isWholeOnline() {
    const get = async (address) => {
      const answer = await within(fetch(`${address}?fresh=${Date.now()}`, { cache: 'no-store' }));
      return answer.ok ? answer.text() : '';
    };
    const script = /<script type="module"[^>]* src="([^"]+)"/.exec(await get(base))?.[1];
    return Boolean(script) && (await get(new URL(script, base))) !== '';
  }

  /**
   * Lets go of the stored files and opens the app from its address. Only once the app is known to be there, because
   * without stored files it needs the internet to open. False if it isn't.
   */
  async function repair() {
    try {
      if (!(await isWholeOnline())) return false;
      const registration = await within(navigator.serviceWorker?.getRegistration(base));
      await within(registration?.unregister());
      for (const name of await caches.keys()) if (name.endsWith(base.href)) await caches.delete(name);
    } catch {
      return false;
    }
    location.reload();
    return true;
  }

  function show() {
    if (!isBlank()) return;
    const box = document.createElement('div');
    box.setAttribute('role', 'alert');
    box.style.cssText = 'max-width:480px;margin:0 auto;padding:calc(24px + env(safe-area-inset-top)) 20px 24px;color:#fff;font:400 17px/1.45 system-ui,sans-serif';
    const add = (kind, words, style = '') => {
      const part = document.createElement(kind);
      part.textContent = words;
      part.style.cssText = style;
      box.append(part);
      return part;
    };
    add('h1', 'The app didn’t open', 'font-size:24px;margin:0 0 12px');
    add('p', 'Your saved data hasn’t been touched. Please don’t remove the app, because that would delete it.');
    const says = add('p', 'While you’re online, tap Open again. The app then gets a fresh copy of itself.');
    const button = add('button', 'Open again', 'width:100%;min-height:52px;border:0;border-radius:26px;background:#2a3ce8;color:#fff;font:700 17px system-ui,sans-serif');
    button.addEventListener('click', async () => {
      button.disabled = true;
      button.textContent = 'Opening…';
      if (await repair()) return;
      button.disabled = false;
      button.textContent = 'Open again';
      says.textContent = 'The app can’t be fetched just now. Check your connection. If that’s fine, wait 10 minutes, then tap Open again.';
    });
    document.getElementById('root')?.replaceChildren(box);
  }

  // A script that can't be loaded will never start the app, so there is nothing to wait for. Once is enough to try by itself.
  window.addEventListener('error', async ({ target }) => {
    if (!(target instanceof HTMLScriptElement) || !isBlank()) return;
    if (sessionStorage.getItem(TRIED) === null) {
      sessionStorage.setItem(TRIED, 'yes');
      if (await repair()) return;
    }
    show();
  }, { capture: true });
  setTimeout(show, SHOW_AFTER);
})();
