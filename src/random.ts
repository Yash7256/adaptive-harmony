import type { HarmonyMode, NeutralTint, PaletteConfig } from './types'
import { clamp, hexFromOklch, normalizeHue, oklchInfo, safeColor, shortestHueDistance } from './gamut'
import { contrastValue } from './contrast'
import { generatePalette, resolveEngineVersion } from './palette'
import { validateConfig } from './config'
import { SCALE_ROLES, SEMANTIC_NAMES, SHADES } from './types'

export interface RandomPaletteOptions {
  seed?: number
  history?: PaletteConfig[]
  maxAttempts?: number
}

export interface RandomPaletteResult {
  config: PaletteConfig
  seed: number
  attempts: number
  rejectedBySimilarity: number
}

const HARMONIES: HarmonyMode[] = ['analogous', 'complementary', 'triadic', 'split-complementary', 'tetradic', 'monochrome']
const TINTS: NeutralTint[] = ['warm', 'neutral', 'cool']

function mulberry32(seed: number): () => number {
  let t = seed >>> 0
  return () => {
    t += 0x6d2b79f5
    let r = Math.imul(t ^ (t >>> 15), t | 1)
    r ^= r + Math.imul(r ^ (r >>> 7), r | 61)
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296
  }
}

function range(rand: () => number, min: number, max: number): number {
  return min + (max - min) * rand()
}

function pick<T>(rand: () => number, items: readonly T[]): T {
  return items[Math.floor(rand() * items.length)]!
}

/** Resolves an unsigned seed using the same crypto-first fallback as random generation. */
export function resolveRandomSeed(): number {
  if (typeof crypto !== 'undefined' && 'getRandomValues' in crypto) {
    const buf = new Uint32Array(1)
    crypto.getRandomValues(buf)
    return buf[0] ?? Date.now()
  }
  return Math.floor(Date.now() + Math.random() * 1_000_000)
}

function signature(config: PaletteConfig) {
  const primary = oklchInfo(safeColor(config.baseColors.primary))
  const secondary = config.baseColors.secondary ? oklchInfo(config.baseColors.secondary) : null
  const accent = config.baseColors.accent ? oklchInfo(config.baseColors.accent) : null
  return {
    harmony: config.harmonyMode,
    tint: config.neutralTint,
    primary,
    secondary,
    accent,
  }
}

function distance(a: PaletteConfig, b: PaletteConfig): number {
  const sa = signature(a)
  const sb = signature(b)
  const hue = (x: number, y: number) => Math.abs(shortestHueDistance(x, y)) / 180
  const dPrimary = hue(sa.primary.h, sb.primary.h) * 0.35 + Math.abs(sa.primary.c - sb.primary.c) * 1.2 + Math.abs(sa.primary.l - sb.primary.l) * 0.8
  const dSecondary = sa.secondary && sb.secondary
    ? hue(sa.secondary.h, sb.secondary.h) * 0.15 + Math.abs(sa.secondary.c - sb.secondary.c) * 0.6 + Math.abs(sa.secondary.l - sb.secondary.l) * 0.4
    : 0.08
  const dAccent = sa.accent && sb.accent
    ? hue(sa.accent.h, sb.accent.h) * 0.15 + Math.abs(sa.accent.c - sb.accent.c) * 0.6 + Math.abs(sa.accent.l - sb.accent.l) * 0.4
    : 0.08
  const dHarmony = sa.harmony === sb.harmony ? 0 : 0.15
  const dTint = sa.tint === sb.tint ? 0 : 0.05
  return dPrimary + dSecondary + dAccent + dHarmony + dTint
}

function isTooSimilar(config: PaletteConfig, history: PaletteConfig[]): boolean {
  return history.some((item) => distance(config, item) < 0.22)
}

function makeCandidate(rand: () => number, seed: number, attempts: number): PaletteConfig {
  const primary = {
    l: range(rand, 0.42, 0.7),
    c: range(rand, 0.1, 0.24),
    h: range(rand, 0, 360),
  }
  const harmonyMode = pick(rand, HARMONIES)
  const neutralTint = pick(rand, TINTS)
  // keep baseColors as primary-only so existing harmony/semantic generators derive the system cohesively
  return {
    schemaVersion: 1,
    engineVersion: 2,
    baseColors: {
      primary: hexFromOklch(primary.l, primary.c, normalizeHue(primary.h)),
      secondary: null,
      accent: null,
    },
    harmonyMode,
    overrides: {},
    locks: [],
    themeModes: { light: true, dark: true },
    neutralTint,
    extensions: {
      colorEngineVersion: 2,
      generator: {
        version: '1.0',
        seed,
        attempts,
        harmony: harmonyMode,
        neutralTint,
        primary: { l: Number(primary.l.toFixed(4)), c: Number(primary.c.toFixed(4)), h: Number(primary.h.toFixed(2)) },
      },
    },
  }
}

function isAccessible(config: PaletteConfig): boolean {
  for (const mode of ['light', 'dark'] as const) {
    const palette = generatePalette(config, 0, mode)
    // key UI/text checks; scale generation already targets contrast for 500/600 on light and 50/100 on dark
    const bg = palette.meta.background
    const checks: Array<[string, string, number]> = [
      [palette.textOn.neutral[50], palette.neutral[50], 4.5],
      [palette.textOn.neutral[900], palette.neutral[900], 4.5],
      [palette.primary[600], bg, 3],
      [palette.semantic.error, bg, 3],
      [palette.semantic.success, bg, 3],
      [palette.semantic.warning, bg, 3],
      [palette.semantic.info, bg, 3],
    ]
    for (const [fg, background, min] of checks) {
      if (contrastValue(fg, background, 'wcag') + 0.01 < min) return false
    }
    // ensure generated scales are valid hex colors
    for (const role of SCALE_ROLES) {
      for (const shade of SHADES) {
        if (!/^#[0-9a-f]{6}$/i.test(palette[role][shade])) return false
      }
    }
    for (const name of SEMANTIC_NAMES) {
      if (!/^#[0-9a-f]{6}$/i.test(palette.semantic[name])) return false
    }
  }
  return resolveEngineVersion(config) === 2
}

function nudgePrimary(config: PaletteConfig, rand: () => number): PaletteConfig {
  const info = oklchInfo(config.baseColors.primary)
  return {
    ...config,
    baseColors: {
      ...config.baseColors,
      primary: hexFromOklch(
        clamp(info.l + range(rand, -0.08, 0.08), 0.38, 0.72),
        clamp(info.c + range(rand, -0.04, 0.04), 0.08, 0.26),
        normalizeHue(info.h + range(rand, -18, 18)),
      ),
    },
  }
}

/** Generate a complete, random, validated palette configuration (seeded). */
export function generateRandomPaletteConfig(options: RandomPaletteOptions = {}): RandomPaletteResult {
  const seed = options.seed ?? resolveRandomSeed()
  const history = (options.history ?? []).slice(-30)
  const maxAttempts = Math.max(1, options.maxAttempts ?? 10)
  const rand = mulberry32(seed)
  let rejectedBySimilarity = 0
  let best: PaletteConfig | null = null

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let candidate = makeCandidate(rand, seed, attempt)
    if (isTooSimilar(candidate, history)) {
      rejectedBySimilarity++
      candidate = { ...candidate, baseColors: { ...candidate.baseColors, primary: hexFromOklch(range(rand, 0.42, 0.7), range(rand, 0.1, 0.24), range(rand, 0, 360)) } }
      if (isTooSimilar(candidate, history) && attempt < maxAttempts) continue
    }

    const validation = validateConfig(candidate)
    if (!validation.valid) continue
    const normalized = validation.config
    if (!isAccessible(normalized)) {
      const nudged = nudgePrimary(normalized, rand)
      const v2 = validateConfig(nudged)
      if (v2.valid && isAccessible(v2.config)) {
        return { config: v2.config, seed, attempts: attempt, rejectedBySimilarity }
      }
      best = best ?? normalized
      continue
    }
    return { config: normalized, seed, attempts: attempt, rejectedBySimilarity }
  }

  // fallback: deterministic safe config
  const fallback = makeCandidate(mulberry32(seed ^ 0xa5a5a5a5), seed, maxAttempts)
  const validated = validateConfig(best ?? fallback)
  return { config: validated.valid ? validated.config : fallback, seed, attempts: maxAttempts, rejectedBySimilarity }
}
