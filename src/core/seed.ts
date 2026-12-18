/** Resolves an unsigned seed using a crypto-first fallback. */
export function resolveRandomSeed(): number {
  if (typeof crypto !== 'undefined' && 'getRandomValues' in crypto) {
    const buf = new Uint32Array(1)
    crypto.getRandomValues(buf)
    return buf[0] ?? Date.now()
  }
  return Math.floor(Date.now() + Math.random() * 1_000_000)
}
