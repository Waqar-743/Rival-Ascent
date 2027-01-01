const VERSION = '0fb51cd81f', FILES = ["./","assets/anton-Byf51wtH.woff2","assets/barlow-DILqtrty.woff2","assets/basalt-Dzl3nqPb.glb","assets/basalt-lite-B8pdgw0l.bin","assets/beds-CZsg_sc7.mp3","assets/bluff-CMfHoUqN.bin","assets/bluff-detail-C0Nasd4i.avif","assets/bluff-floor-BkO1EcvQ.avif","assets/bluff-props-CycumU2p.avif","assets/bluff-sky-ByeyVdtM.avif","assets/brass-D3DDOa6a.glb","assets/brass-lite-LhaU7aQc.bin","assets/challengers-DAAJ8ffm.webp","assets/cinder-Cst0GRQa.bin","assets/cinder-detail-BZe9ZEte.avif","assets/cinder-floor-BVNMhLql.avif","assets/cinder-props-aLT2XgcE.avif","assets/cinder-sky-CS0UnAoV.avif","assets/crowd--wioSxIL.avif","assets/crowd-lite-CKehR9Lc.webp","assets/dusk-DVOlKdLB.glb","assets/dusk-lite-CU58jxAn.bin","assets/ember-DnUtPwBL.glb","assets/ember-lite-CEhrex8p.bin","assets/falls-DPDVabbm.bin","assets/falls-detail-C7hOmP8b.avif","assets/falls-floor-BcseTfaw.avif","assets/falls-sky-B-Dr3GjL.avif","assets/flare-Dr4vvdBg.glb","assets/flare-lite-B08g5618.bin","assets/floe-Bi4m4Onb.bin","assets/floe-detail-pYTcPhzW.avif","assets/floe-floor-Bn6Sl1yf.avif","assets/floe-props-CJYGl7VB.avif","assets/floe-sky-O4QFcElf.avif","assets/fuji-DodwPrSK.bin","assets/fuji-detail-HWemye9J.avif","assets/fuji-floor-DMgDytvF.avif","assets/fuji-props-C3gZekB0.avif","assets/fuji-sky-B7ikAvMe.avif","assets/fx-B1kshQYM.mp3","assets/fx-CwN0WIQD.avif","assets/harvest-BwztgyaJ.bin","assets/harvest-detail-Bx52IHgk.avif","assets/harvest-floor-B6XpvVjo.avif","assets/harvest-props-DokSO19h.avif","assets/harvest-sky-DGYtwvHA.avif","assets/impact-BooE8EQw.png","assets/index-BP_TbMpb.js","assets/index-DLES66l3.css","assets/kite-FFwUWWQA.glb","assets/kite-lite-BOFMT3tg.bin","assets/moves-DfJ_oncJ.bin","assets/nova-CjrpajA2.glb","assets/nova-lite-D9Cq5cVr.bin","assets/places-qvd5Rv0-.webp","assets/pollen-DHcuEIix.glb","assets/pollen-lite-S0PtjuDW.bin","assets/relay-BSD0jFAM.bin","assets/relay-detail-DTZhKjef.avif","assets/relay-floor-BQq4A_kG.avif","assets/relay-props-CqErAwzT.avif","assets/relay-sky-BfUNpfLt.avif","assets/rime-DhTU4SKk.glb","assets/rime-lite-To6Tr0p5.bin","assets/roster-SYs1rUxl.webp","assets/score-yozfqjna.mp3","assets/shrine-DCeflgID.bin","assets/shrine-detail-DF5bX0H0.avif","assets/shrine-floor-DVk8VtyF.avif","assets/shrine-props-wE5gKrhI.avif","assets/shrine-sky-zOcRTFjm.avif","assets/slate-hNADLKR_.glb","assets/slate-lite-BNObqwnA.bin","assets/spire-abSOJpOW.bin","assets/spire-detail-CqCuq6N2.avif","assets/spire-floor-BBoHJX5z.avif","assets/spire-props-BD2MPlgN.avif","assets/spire-sky-Buwln9yl.avif","assets/tide-B6Ckwlta.glb","assets/tide-lite-t6X31oY_.bin","assets/veil-CKkUFGCY.glb","assets/veil-lite-D2HCLSdu.bin","assets/voice-C4np92e0.mp3","icon-192.png","icon-512.png","icon.svg","index.html","manifest.webmanifest"]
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
