// Clip fractions are also the replay clock. The lance leaves the glove at release.
export const lanceDistance = (u: number) => 0.67 + Math.max(0, u - 0.34) * 8.5
