/* Every Box Opens: keeps the whole course on the device, so it opens and works offline.
   The course is kept as one complete set of files. Each launch looks for a newer set in the
   background; a newer set takes over at the next launch, or at once if the reader reloads, so a
   page never mixes files from two versions. Add every new file of the course to FILES. */
const FILES = [
  'index.html', 'manifest.webmanifest',
  'css/book.css', 'js/core.js', 'js/contents.js',
  // one line per written system, in route order
  'js/ch01-dropbox.js',
  'js/ch02-crawler.js',
  'fonts/literata-latin.woff2', 'fonts/literata-latin-ext.woff2',
  'fonts/literata-italic-latin.woff2', 'fonts/literata-italic-latin-ext.woff2',
  'fonts/plex-mono-400-latin.woff2', 'fonts/plex-mono-400-latin-ext.woff2',
  'fonts/plex-mono-500-latin.woff2', 'fonts/plex-mono-500-latin-ext.woff2',
  'icons/icon.svg', 'icons/apple-touch-icon.png', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png',
];
const PREFIX = 'every-box-opens-', META = PREFIX + 'meta', RECHECK = 5 * 60 * 1000;
const url = f => new URL(f, self.registration.scope).href;
const isText = f => !/\.(woff2|png|svg)$/.test(f);

let state = null; // { current, pending, checked }: cache names of the set in use and a newer set, if any
async function load() {
  if (state) return state;
  const r = await (await caches.open(META)).match('state');
  state = r ? await r.json() : { current: null, pending: null, checked: 0 };
  return state;
}
async function save() {
  await (await caches.open(META)).put('state', new Response(JSON.stringify(state), { headers: { 'Content-Type': 'application/json' } }));
}

// Fetch a complete set into a new cache. Text files come from the network; fonts and icons are
// copied from the set in use when it has them. Any failure discards the partial set.
async function download(from) {
  const name = PREFIX + Date.now(), c = await caches.open(name), old = from ? await caches.open(from) : null;
  try {
    await Promise.all(FILES.map(async f => {
      const kept = !isText(f) && old && await old.match(url(f));
      const res = kept || await fetch(new Request(url(f), { cache: 'no-cache' }));
      if (!res.ok) throw new Error(f + ' ' + res.status);
      await c.put(url(f), res);
    }));
    return name;
  } catch (err) { await caches.delete(name); throw err; }
}

async function sameText(a, b) {
  const ca = await caches.open(a), cb = await caches.open(b);
  for (const f of FILES.filter(isText)) {
    const [x, y] = await Promise.all([ca.match(url(f)), cb.match(url(f))]);
    if (!x || !y || await x.text() !== await y.text()) return false;
  }
  return true;
}

async function tidy() {
  const keep = new Set([META, state.current, state.pending]);
  for (const k of await caches.keys()) if (k.startsWith(PREFIX) && !keep.has(k)) await caches.delete(k);
}

// Look for a newer course in the background and tell open pages when one is ready.
async function check(force) {
  await load();
  if (!state.current || (!force && Date.now() - state.checked < RECHECK)) return;
  state.checked = Date.now(); await save();
  const name = await download(state.current);
  if (await sameText(state.current, name)) { await caches.delete(name); return; }
  if (state.pending) await caches.delete(state.pending);
  state.pending = name; await save();
  for (const c of await self.clients.matchAll({ type: 'window' })) c.postMessage('course-updated');
}

// A phone app can stay open for days: the page asks again when it comes back into view.
self.addEventListener('message', e => {
  if (e.data === 'check' || e.data === 'check-now') e.waitUntil(check(e.data === 'check-now').catch(() => {}));
});

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    await load();
    const name = await download(state.current);
    state.checked = Date.now();
    if (!state.current) state.current = name;
    else if (await sameText(state.current, name)) await caches.delete(name);
    else { if (state.pending) await caches.delete(state.pending); state.pending = name; }
    await save();
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => { await load(); await tidy(); await self.clients.claim(); })());
});

self.addEventListener('fetch', e => {
  const req = e.request, u = new URL(req.url);
  if (req.method !== 'GET' || u.origin !== self.location.origin) return;
  const nav = req.mode === 'navigate';
  e.respondWith((async () => {
    await load();
    // a launch or reload is the moment a waiting newer set takes over
    if (nav && state.pending) { state.current = state.pending; state.pending = null; await save(); await tidy(); }
    if (nav) e.waitUntil(check(false).catch(() => {}));
    const hit = state.current && await (await caches.open(state.current)).match(nav ? url('index.html') : u.origin + u.pathname);
    return hit || fetch(req);
  })());
});
