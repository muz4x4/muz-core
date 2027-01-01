/**
 * Shows Google's own list, where the user lets the app open a file that somebody shows them. The app leaves what is needed
 * in this window's storage, and it is taken out at once. Then it goes back to the app, which looks for itself whether the
 * file may be opened. Nothing of the user's is read here.
 */
(() => {
  const app = new URL('.', document.currentScript.src);
  const note = `${app.pathname.split('/').at(-2)}:pick`;
  const says = document.getElementById('says');
  const given = (() => {
    try {
      return JSON.parse(sessionStorage.getItem(note) ?? 'null');
    } catch {
      return null;
    }
  })();
  sessionStorage.removeItem(note);
  const goBack = () => location.replace(`${app.href}#/look${given ? `/${encodeURIComponent(given.code)}` : ''}`);
  document.getElementById('back').addEventListener('click', goBack);
  if (!given) return goBack();

  const fail = () => { says.textContent = 'Google’s list didn’t open. Check that you’re online, go back, and try again.'; };
  const script = document.createElement('script');
  script.src = 'https://apis.google.com/js/api.js';
  script.onerror = fail;
  script.onload = () => window.gapi.load('picker', { onerror: fail, callback: () => {
    const { picker } = window.google;
    const one = new picker.DocsView(picker.ViewId.DOCS).setFileIds(given.file);
    // In case the first list stays empty.
    const all = new picker.DocsView(picker.ViewId.DOCS).setOwnedByMe(false).setMode(picker.DocsViewMode.LIST);
    new picker.PickerBuilder().addView(one).addView(all)
      .setOAuthToken(given.token).setDeveloperKey(given.key).setAppId(given.project)
      .setTitle('Choose the file')
      .setCallback(({ action }) => { if (action === picker.Action.PICKED || action === picker.Action.CANCEL) goBack(); })
      .build().setVisible(true);
    says.textContent = 'Tap the file, then Select.';
  } });
  document.head.append(script);
})();
