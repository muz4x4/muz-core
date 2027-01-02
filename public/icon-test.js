/* The trial in icon-test.html. Way 1 gives the icon a start address of its own. Way 2 leaves the address to the device. */
(() => {
  const asked = new URLSearchParams(location.search);
  const way = asked.get('way');
  const page = location.origin + location.pathname;
  const isIcon = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  // WebKit keeps the first manifest that a page links, so this is the only one.
  if (!isIcon && way !== '2') {
    const link = document.createElement('link');
    link.rel = 'manifest';
    link.href = `data:application/manifest+json,${encodeURIComponent(JSON.stringify({
      name: 'Icon test', short_name: 'Icon test', display: 'standalone', start_url: way === '1' ? `${page}?way=1&for=Kim` : page,
      icons: [{ src: new URL('icon-192.png', page).href, sizes: '192x192', type: 'image/png' }],
    }))}`;
    document.head.append(link);
  }
  addEventListener('DOMContentLoaded', () => {
    const remembers = asked.get('for') === 'Kim' && (way === '1' || way === '2');
    document.getElementById(isIcon ? (remembers ? 'worked' : 'forgot') : remembers ? 'add' : 'choose').hidden = false;
    for (const place of document.querySelectorAll('[data-way]')) place.textContent = way;
  });
})();
