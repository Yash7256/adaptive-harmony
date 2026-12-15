import { converter, formatHex, inGamut, parse, type Color, type Oklch } from 'culori'

const FALLBACK_COLOR = '#000000'
const ACHROMATIC_EPSILON = 0.0008
const MAX_SEARCH_CHROMA = 0.4

const toRgb = converter('rgb')
const toOklch = converter('oklch')
const toOklab = converter('oklab')
const toP3 = converter('p3')
const rgbInGamut = inGamut('rgb')
const p3InGamut = inGamut('p3')
const MAX_P3_CHROMA = 0.5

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

/** Formats an OKLCH color directly in Display P3 without first clipping to sRGB. */
export function p3FromOklch(l: number, c: number, h: number): string {
  const safeL = clamp(Number.isFinite(l) ? l : 0.6, 0, 1)
  const safeH = normalizeHue(h)
  const safeC = Math.min(Math.max(0, Number.isFinite(c) ? c : 0), maxP3Chroma(safeL, safeH))
  const converted = toP3({ mode: 'oklch', l: safeL, c: safeC, h: safeH })
  if (!converted || !p3InGamut(converted)) return 'color(display-p3 0 0 0)'
  const p3 = converted as { r?: number; g?: number; b?: number }
  const round = (channel: number) => Math.round(channel * 1000) / 1000
  return `color(display-p3 ${round(p3.r ?? 0)} ${round(p3.g ?? 0)} ${round(p3.b ?? 0)})`
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

export function normalizeHue(hue: number): number {
  if (!Number.isFinite(hue)) return 0
  return ((hue % 360) + 360) % 360
}

export function shortestHueDistance(from: number, to: number): number {
  const delta = normalizeHue(to) - normalizeHue(from)
  if (delta > 180) return delta - 360
  if (delta < -180) return delta + 360
  return delta
}

export function parseColor(value: string | null | undefined): Color | null {
  if (!value) return null
  const parsed = parse(value.trim())
  if (!parsed) return null
  const rgb = toRgb(parsed)
  return rgb ? (rgb as Color) : null
}

export function normalizeColor(value: string | null | undefined): string | null {
  const rgb = parseColor(value)
  return rgb ? formatHex(rgb) : null
}

export function safeColor(value: string | null | undefined): string {
  return normalizeColor(value) ?? FALLBACK_COLOR
}

export interface OklchValues {
  l: number
  c: number
  h: number
}

export type ColorSpace = 'srgb' | 'display-p3' | 'oklch'

/**
 * Reads OKLCH values and gives achromatic colors a usable hue. Culori reports
 * undefined/NaN hue for grays; v2 keeps the fallback hue so hue math never
 * crashes.
 */
export function oklchInfo(value: string, fallbackHue = 0): OklchValues {
  const color = toOklch(safeColor(value)) as Oklch | undefined
  const rawL = color?.l
  const rawC = color?.c
  const rawH = color?.h
  const l = Number.isFinite(rawL) ? clamp(rawL as number, 0, 1) : 0.6
  const c = Number.isFinite(rawC) ? Math.max(0, rawC as number) : 0
  const h = c <= ACHROMATIC_EPSILON || !Number.isFinite(rawH) ? normalizeHue(fallbackHue) : normalizeHue(rawH as number)
  return { l, c, h }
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

/**
 * Converts between explicit color spaces through OKLCH. Conversions to RGB
 * use the engine's deterministic chroma fitting; P3 output does not pass
 * through sRGB. Returns null for invalid input or a source-space mismatch.
 */
export function convertColorSpace(value: string, source: ColorSpace, destination: ColorSpace): string | null {
  const parsed = parse(value.trim())
  if (!parsed) return null
  if (source === 'display-p3' && parsed.mode !== 'p3') return null
  if (source === 'oklch' && parsed.mode !== 'oklch') return null
  if (source === 'srgb' && (parsed.mode === 'p3' || parsed.mode === 'oklch')) return null

  const color = toOklch(parsed) as Oklch | undefined
  if (!color || !Number.isFinite(color.l) || !Number.isFinite(color.c)) return null
  const hue = Number.isFinite(color.h) ? color.h : 0
  if (destination === 'srgb') return hexFromOklch(color.l, color.c, hue)
  if (destination === 'display-p3') return p3FromOklch(color.l, color.c, hue)

  const round = (number: number, digits: number) => {
    const factor = 10 ** digits
    return Math.round(number * factor) / factor
  }
  return `oklch(${round(color.l, 4)} ${round(color.c, 4)} ${round(hue, 1)})`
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

export function hexFromOklch(l: number, c: number, h: number): string {
  const safeL = clamp(Number.isFinite(l) ? l : 0.6, 0, 1)
  const safeH = normalizeHue(h)
  const fitted = fitChroma(safeL, Math.max(0, Number.isFinite(c) ? c : 0), safeH)
  return formatHex({ mode: 'oklch', l: safeL, c: fitted, h: safeH })
}

export function deltaEOkLab(a: string, b: string): number {
  const left = toOklab(safeColor(a))
  const right = toOklab(safeColor(b))
  if (!left || !right) return Number.POSITIVE_INFINITY
  const dl = (left.l ?? 0) - (right.l ?? 0)
  const da = (left.a ?? 0) - (right.a ?? 0)
  const db = (left.b ?? 0) - (right.b ?? 0)
  return Math.sqrt(dl * dl + da * da + db * db)
}

/** P3 representation of an sRGB fallback color, or null when it cannot be expressed. */
export function p3String(value: string): string | null {
  const converted = toP3(safeColor(value))
  if (!converted || !p3InGamut(converted)) return null
  const p3 = converted as { r?: number; g?: number; b?: number }
  const round = (channel: number) => Math.round(channel * 1000) / 1000
  return `color(display-p3 ${round(p3.r ?? 0)} ${round(p3.g ?? 0)} ${round(p3.b ?? 0)})`
}

export function oklchString(value: string): string {
  const { l, c, h } = oklchInfo(value)
  const round = (number: number, decimals: number) => {
    const factor = 10 ** decimals
    return Math.round(number * factor) / factor
  }
  return `oklch(${round(l, 4)} ${round(c, 4)} ${round(h, 1)})`
}
