// Keeps the whole game on the device, so it starts without internet. The build writes VERSION and FILES in front of this.
const NOW = 'rival-ascent-' + VERSION
const asset = (file) => file.startsWith('assets/')

self.addEventListener('install', (e) => e.waitUntil((async () => {
  const now = await caches.open(NOW)
  await Promise.all(FILES.map(async (file) => {
    // An asset gets a new name when it changes, so a copy from an older version is still right and needs no download.
    const kept = asset(file) && await caches.match(file)
    // The page keeps its name. Ask the server for it, or the browser may hand over the page of the older version.
    await (kept ? now.put(file, kept) : now.add(new Request(file, { cache: asset(file) ? 'default' : 'no-cache' })))
  }))
  await self.skipWaiting()
})()))

self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()))

// A page that is still open may need files of the older version, so they go only when the game is opened again.
const tidy = async () => {
  for (const name of await caches.keys()) if (name.startsWith('rival-ascent-') && name !== NOW) await caches.delete(name)
}
const find = async (request) =>
  (await (await caches.open(NOW)).match(request, { ignoreSearch: true })) ?? (await caches.match(request, { ignoreSearch: true })) ?? fetch(request)

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return
  if (e.request.mode === 'navigate') e.waitUntil(tidy())
  e.respondWith(find(e.request))
})
