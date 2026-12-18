import { inGamut, parse, type Color } from 'culori'
import { clamp, normalizeHue } from './math'

const MAX_SEARCH_CHROMA = 0.4
const MAX_P3_CHROMA = 0.5

const rgbInGamut = inGamut('rgb')
const p3InGamut = inGamut('p3')

/** Largest in-gamut chroma for a fixed OKLCH lightness and hue in P3. */
export function maxP3Chroma(l: number, h: number): number {
  const safeL = clamp(l, 0, 1)
  const safeH = normalizeHue(h)
  let low = 0
  let high = MAX_P3_CHROMA

  if (p3InGamut({ mode: 'oklch', l: safeL, c: high, h: safeH })) return high

  for (let index = 0; index < 26; index += 1) {
    const middle = (low + high) / 2
    if (p3InGamut({ mode: 'oklch', l: safeL, c: middle, h: safeH })) low = middle
    else high = middle
  }

  return low
}

export function isInGamut(color: Color | string): boolean {
  try {
    return rgbInGamut(color)
  } catch {
    return false
  }
}

/** Independently checks a color against the Display P3 gamut. */
export function isInP3Gamut(color: Color | string): boolean {
  try {
    return p3InGamut(typeof color === 'string' ? parse(color) ?? color : color)
  } catch {
    return false
  }
}

/** Largest in-gamut chroma for a fixed OKLCH lightness and hue. */
export function maxChroma(l: number, h: number): number {
  const safeL = clamp(l, 0, 1)
  const safeH = normalizeHue(h)
  let low = 0
  let high = MAX_SEARCH_CHROMA

  if (rgbInGamut({ mode: 'oklch', l: safeL, c: high, h: safeH })) return high

  for (let index = 0; index < 26; index += 1) {
    const middle = (low + high) / 2
    if (rgbInGamut({ mode: 'oklch', l: safeL, c: middle, h: safeH })) low = middle
    else high = middle
  }

  return low
}

/** Reduces chroma only; hue and lightness stay untouched. */
export function fitChroma(l: number, c: number, h: number): number {
  if (!Number.isFinite(c) || c <= 0) return 0
  return Math.min(Math.max(0, c), maxChroma(l, h))
}
