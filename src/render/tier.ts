export type Lite = 0 | 1 | 2

/** Some WebViews expose only "WebKit WebGL", or omit memory entirely.
 * Treat absent hints as unknown, never as a zero-core or zero-memory phone. */
export function phoneTier(phone: boolean, gpu: string, cores: number, memory?: number): Lite {
  if (!phone) return 0
  const small = cores > 0 && cores <= 4 || !!memory && memory <= 2
  if (/PowerVR.*(?:GE\s*8\d{3}|G[56]\d{3})|Mali[- ]?(?:4\d{2}|T[67]\d{2}|G31(?!\d))|Adreno\D*[34]\d{2}/i.test(gpu)) return 2
  if (/Mali[- ]?(?:T\d{3}|G(?:5[127]|68)(?!\d))|Adreno\D*(?:5\d{2}|6(?:0\d|1\d|20))\b|PowerVR/i.test(gpu)) return small ? 2 : 1
  if (/Apple|Adreno\D*[6-9]\d{2}|Mali[- ]?G[67]\d{1,2}|Immortalis|Xclipse|Tegra/i.test(gpu)) return 0
  return small ? 2 : 1
}

export function testTier(hash: string) {
  const value = new URLSearchParams(hash.slice(1)).get('lite')
  return value === '0' || value === '1' || value === '2' ? Number(value) as Lite : undefined
}

export function initialStep(tier: Lite, touch: boolean, saved: string | null) {
  const home = tier === 2 ? 0 : tier === 1 ? 1 : touch ? 2 : 4
  if (saved === null || !/^(?:-1|[0-5])$/.test(saved)) return home
  const rung = Number(saved) + 1
  return tier && rung > home + 1 ? home : rung
}
