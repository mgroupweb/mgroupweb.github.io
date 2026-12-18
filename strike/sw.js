// Mgroup Strike: keeps the game's assets on disk. A release registers this file with a new ?v=, and then every stored file is checked once with its ETag (304 = keep).
const V = new URL(self.location.href).searchParams.get('v') || '0', STORE = 'strike-assets', SEEN = 'strike-seen-' + V;
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('strike-seen-') && k !== SEEN).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
const put = (store, seen, url, res) => Promise.all([store.put(url, res), seen.put(url, new Response(''))]).catch(() => {}); // a full disk must not break the game
async function serve(e, url, fresh) {
  const store = await caches.open(STORE), seen = await caches.open(SEEN), hit = await store.match(url);
  if (hit && await seen.match(url)) return hit;
  const tag = hit && hit.headers.get('etag');
  try {
    const res = await fetch(url, tag ? { headers: { 'If-None-Match': tag } } : fresh ? {} : { cache: 'no-cache' });
    if (res.status === 304 && hit) { e.waitUntil(seen.put(url, new Response('')).catch(() => {})); return hit; }
    if (res.status === 200) e.waitUntil(put(store, seen, url, res.clone()));
    return res.ok || !hit ? res : hit;
  } catch (err) { if (hit) return hit; throw err; }
}
self.addEventListener('fetch', (e) => {
  const r = e.request, u = new URL(r.url); if (r.method !== 'GET' || r.headers.has('range') || u.origin !== location.origin || !u.pathname.includes('/strike/assets/')) return;
  e.respondWith(serve(e, u.origin + u.pathname));
});
self.addEventListener('message', (e) => { const list = e.data && e.data.keep; if (!Array.isArray(list)) return; // what the first visit loaded before this worker was in charge
  e.waitUntil((async () => { for (const u of list) { const url = new URL(u); if (url.origin === location.origin && url.pathname.includes('/strike/assets/')) await serve(e, url.origin + url.pathname, true).catch(() => {}); } })()); });
