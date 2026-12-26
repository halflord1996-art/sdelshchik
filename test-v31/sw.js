// The build script inserts the exact static asset list and version.
const assets = ["assets/captcha-D6yhZGIl.js","assets/feedback-Br6zAiV4.js","assets/former-BZt5HrlA.js","assets/index-DIN_3ajL.js","assets/index-DVJkTPZf.css","assets/personalVault-BtU1-Eat.js","assets/personalVault-COF4RQpH.css","assets/release-config-DYU_HtNV.css","assets/release-config-Diy1ARJV.js","assets/settings-CLMkWB4m.css","assets/settings-jaT_mDix.js","assets/team-Cj7AXcdE.js","assets/theme-BFfjvJWO.js","assets/theme-gRVXCTt6.css","assets/v3-leader-Csht1YNL.js","icon-180.png","icon-192.png","icon-512.png","icon.svg","index.html","install.css","install.js","manifest.webmanifest","team.html"];
const scope = new URL(self.registration.scope);
const enabled = scope.pathname === '/test-v31/';
const prefix = 'sdel-pwa:' + scope.href + ':';
const name = prefix + '04b0d3a3948935b51305';
const canonical = new URL('index.html', scope).href;
const allowed = new Set(assets.map(path => new URL(path, scope).href));
self.addEventListener('install', event => {
  if (!enabled) return;
  event.waitUntil((async () => {
    const cache = await caches.open(name);
    try {
      // Never include authenticated endpoints, cookies, redirects or query strings.
      for (const url of allowed) {
        const request = new Request(url, {credentials:'omit',cache:'reload',redirect:'error'});
        const response = await fetch(request);
        if (!response.ok || response.redirected || response.url !== url) throw new Error('Static asset unavailable');
        await cache.put(url, response);
      }
    } catch(error) {
      await caches.delete(name);
      throw error;
    }
  })());
});
self.addEventListener('message', event => {
  if (enabled && event.data?.type === 'SDEL_ACTIVATE_UPDATE' && event.source?.url?.startsWith(scope.href)) event.waitUntil(self.skipWaiting());
});
self.addEventListener('activate', event => {
  if (!enabled) return;
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if(key.startsWith(prefix) && key !== name) await caches.delete(key);
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', event => {
  if (!enabled || event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== scope.origin || url.search || url.hash || !url.pathname.startsWith(scope.pathname)) return;
  const key = url.href === scope.href ? canonical : url.href;
  if (!allowed.has(key)) return;
  // The exact versioned shell and immutable static assets only; never runtime cache.
  event.respondWith(caches.open(name).then(cache => cache.match(key)).then(response => response || fetch(event.request)));
});
