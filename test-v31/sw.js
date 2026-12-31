// The build script inserts the exact static asset list and version.
const assets = ["assets/feedback-BBmRgZaF.js","assets/former-ehbwOK4C.js","assets/hcaptcha-preflight-CQTecqVL.js","assets/index-Ch0okSQ2.js","assets/index-DVJkTPZf.css","assets/personalVault-DEop5Z82.css","assets/personalVault-NuDjh8Pm.js","assets/profession-catalog-DvCATGvh.js","assets/release-config-CjKfBl-_.js","assets/release-config-DYU_HtNV.css","assets/settings-BZpiPdHm.css","assets/settings-BmshV5NQ.js","assets/team-BbSTJ2H7.js","assets/theme-CleSo5kj.js","assets/theme-gRVXCTt6.css","assets/v3-leader-D8PwfezH.js","icon-180.png","icon-192.png","icon-512.png","icon.svg","index.html","install.css","install.js","manifest.webmanifest","offline-company.html","team.html"];
const scope = new URL(self.registration.scope);
const enabled = scope.pathname === "/test-v31/";
const prefix = 'sdel-pwa:' + scope.href + ':';
const name = prefix + 'b74a65bbbf54dd03799f';
const canonical = new URL('index.html', scope).href;
const team = new URL('team.html', scope).href;
const offlineCompany = new URL('offline-company.html', scope).href;
// Only routine navigation routes can use the offline informational screen.
// Never use callbacks, invitation/recovery query parameters, or arbitrary query strings as cache keys.
function isRoutineTeamNavigation(url) {
  if (url.pathname !== new URL(team).pathname) return false;
  const entries = [...url.searchParams];
  return !entries.length || (entries.length === 1 && entries[0][0] === 'open'
    && ['records','lead','join'].includes(entries[0][1]));
}
async function companyNavigation() {
  const cache = await caches.open(name);
  // A cold company entry must never restore a private snapshot or trust a stored session.
  // Check availability of this public static page before starting the normal authenticated UI.
  // Do not fetch any query or fragment from the address, or cache this probe's response.
  try {
    const response = await fetch(new Request(team,{credentials:'omit',cache:'no-store',redirect:'error'}));
    if (!response.ok || response.redirected || response.url !== team) throw Error('Company shell unavailable');
    return await cache.match(team) || response;
  } catch {
    // Standalone informational page: no auth SDK, no stored-account identifiers,
    // no confidential data, no draft decryption, no server-side actions.
    return await cache.match(offlineCompany) || Response.error();
  }
}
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
  if (url.origin !== scope.origin || url.hash || !url.pathname.startsWith(scope.pathname)) return;
  if (event.request.mode === 'navigate' && isRoutineTeamNavigation(url)) {
    event.respondWith(companyNavigation());
    return;
  }
  if (url.search) return;
  const key = url.href === scope.href ? canonical : url.href;
  if (!allowed.has(key)) return;
  // The exact versioned shell and immutable static assets only; never runtime cache.
  event.respondWith(caches.open(name).then(cache => cache.match(key)).then(response => response || fetch(event.request)));
});
