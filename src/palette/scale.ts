import { contrastValue, readableTextColor, solveLightness } from '../accessibility/contrast'
import { hexFromOklch, normalizeColor, oklchInfo, p3FromOklch } from '../color/color-space'
import { maxChroma, maxP3Chroma } from '../color/gamut'
import { clamp, normalizeHue } from '../color/math'
import type { ContrastMode, PaletteConfig, PaletteMode, Scale, ScaleRole, Shade } from '../core/types'
import { SHADES } from '../core/types'

export const LIGHT_SHADE_LIGHTNESS: Record<Shade, number> = {
  50: 0.97,
  100: 0.94,
  200: 0.88,
  300: 0.81,
  400: 0.72,
  500: 0.63,
  600: 0.54,
  700: 0.45,
  800: 0.36,
  900: 0.28,
  950: 0.18,
}

const MIN_LIGHTNESS_STEP = 0.004
const LIGHTNESS_FLOOR = 0.06
const MAX_ADJACENT_CHROMA_DELTA = 0.12

/** 8-bit HEX quantizes near-black OKLCH steps, so spacing grows near the floor. */
function lightnessStep(reference: number): number {
  return reference < 0.24 ? 0.016 : MIN_LIGHTNESS_STEP
}

export interface BuildScaleOptions {
  background: string
  mode?: PaletteMode
  contrastMode?: ContrastMode
  lightnessMap?: Record<Shade, number>
  chromaScale?: number
  minChroma?: number
  minChromaPercent?: number
  maxChromaPercent?: number
  hueDrift?: number
  fallbackHue?: number
  anchor?: string
  contrastTargets?: Partial<Record<Shade, number>>
  gamut?: 'srgb' | 'p3'
}

interface ContrastSolution {
  lightness: number
  chroma: number
}

function shadeRatio(target: number, map: Record<Shade, number>): number {
  return clamp((map[950] - target) / (map[950] - map[50]), 0, 1)
}

function enforceMonotonic(lightness: Record<Shade, number>, increasesWithLightness: boolean): void {
  if (increasesWithLightness) {
    for (let index = SHADES.length - 2; index >= 0; index -= 1) {
      const current = SHADES[index]
      const next = SHADES[index + 1]
      lightness[current] = clamp(
        lightness[current],
        lightness[next] + lightnessStep(lightness[next]),
        0.98,
      )
    }
    return
  }

  for (let index = 1; index < SHADES.length; index += 1) {
    const current = SHADES[index]
    const previous = SHADES[index - 1]
    lightness[current] = clamp(
      lightness[current],
      LIGHTNESS_FLOOR,
      lightness[previous] - lightnessStep(lightness[previous]),
    )
  }
}

/**
 * Gamut capacity can change sharply between neighboring OKLCH lightnesses.
 * Reduce the higher chroma in an adjacent pair so the generated ramp does
 * not acquire isolated saturation spikes or sudden dull patches.
 */
function smoothAdjacentChroma(chroma: Record<Shade, number>, fixedShade: Shade | null): void {
  for (let pass = 0; pass < SHADES.length; pass += 1) {
    let changed = false
    for (let index = 1; index < SHADES.length; index += 1) {
      const previous = SHADES[index - 1]
      const current = SHADES[index]
      // The user-provided primary anchor remains exact; its immediate
      // neighbors are not altered to match its chroma.
      if (previous === fixedShade || current === fixedShade) continue
      if (chroma[current] > chroma[previous] + MAX_ADJACENT_CHROMA_DELTA) {
        chroma[current] = chroma[previous] + MAX_ADJACENT_CHROMA_DELTA
        changed = true
      } else if (chroma[previous] > chroma[current] + MAX_ADJACENT_CHROMA_DELTA) {
        chroma[previous] = chroma[current] + MAX_ADJACENT_CHROMA_DELTA
        changed = true
      }
    }
    if (!changed) return
  }
}

function contrastTarget(target: number, mode: ContrastMode): number {
  if (mode === 'wcag') return target
  if (target >= 4.5) return 45
  if (target >= 3) return 30
  return target * 10
}

/** HEX rounding can shave a few hundredths off a solved ratio. */
function solverTarget(target: number, mode: ContrastMode): number {
  return contrastTarget(target, mode) + (mode === 'wcag' ? 0.06 : 1)
}

/**
 * Solves contrast while holding hue. If the requested chroma cannot reach the
 * target, chroma is reduced instead of channel-clamping the resulting color.
 */
function solveContrast(
  target: number,
  background: string,
  hue: number,
  chroma: number,
  mode: ContrastMode,
): ContrastSolution {
  let candidateChroma = Math.max(0, chroma)
  for (let attempt = 0; attempt < 14; attempt += 1) {
    const lightness = solveLightness(target, background, hue, candidateChroma, mode)
    const color = hexFromOklch(lightness, candidateChroma, hue)
    if (contrastValue(color, background, mode) + 0.01 >= target) {
      return { lightness, chroma: candidateChroma }
    }
    candidateChroma *= 0.82
  }
  return { lightness: solveLightness(target, background, hue, 0, mode), chroma: 0 }
}

export function buildScale(base: string, options: BuildScaleOptions): Scale {
  const map = options.lightnessMap ?? LIGHT_SHADE_LIGHTNESS
  const contrastMode = options.contrastMode ?? 'wcag'
  const info = oklchInfo(base, options.fallbackHue ?? 0)
  const chromaScale = options.chromaScale ?? 1
  const requestedChroma = info.c * chromaScale
  const gamutChroma = options.gamut === 'p3' ? maxP3Chroma : maxChroma
  const lightness = {} as Record<Shade, number>
  const contrastChroma = {} as Partial<Record<Shade, number>>

  for (const shade of SHADES) {
    const ratio = shadeRatio(map[shade], map)
    const bias = (info.l - 0.6) * (1 - Math.abs(ratio - 0.45) * 1.1)
    lightness[shade] = clamp(map[shade] + bias * 0.6, LIGHTNESS_FLOOR, 0.98)
  }

  const contrastAt = (l: number, chroma: number) =>
    contrastValue(hexFromOklch(l, chroma, info.h), options.background, contrastMode)
  const increasesWithLightness = contrastAt(1, 0) >= contrastAt(0, 0)

  const targets = options.contrastTargets ?? { 500: 3, 600: 4.5 }
  for (const [shadeValue, requestedTarget] of Object.entries(targets)) {
    if (requestedTarget === undefined) continue
    const shade = Number(shadeValue) as Shade
    if (!SHADES.includes(shade)) continue
    const solution = solveContrast(
      solverTarget(requestedTarget, contrastMode),
      options.background,
      info.h,
      requestedChroma,
      contrastMode,
    )
    contrastChroma[shade] = solution.chroma
    lightness[shade] = increasesWithLightness
      ? Math.max(lightness[shade], solution.lightness)
      : Math.min(lightness[shade], solution.lightness)
  }

  const pairTarget = contrastTarget(4.5, contrastMode)
  const lightSwatch = hexFromOklch(lightness[50], contrastChroma[50] ?? requestedChroma, info.h)
  const darkSwatch = hexFromOklch(lightness[950], contrastChroma[950] ?? requestedChroma, info.h)
  if (contrastValue(lightSwatch, darkSwatch, contrastMode) < pairTarget) {
    if (increasesWithLightness) {
      const solution = solveContrast(
        solverTarget(4.5, contrastMode),
        darkSwatch,
        info.h,
        contrastChroma[50] ?? requestedChroma,
        contrastMode,
      )
      contrastChroma[50] = solution.chroma
      lightness[50] = Math.max(lightness[50], solution.lightness)
    } else {
      const solution = solveContrast(
        solverTarget(4.5, contrastMode),
        lightSwatch,
        info.h,
        contrastChroma[950] ?? requestedChroma,
        contrastMode,
      )
      contrastChroma[950] = solution.chroma
      lightness[950] = Math.min(lightness[950], solution.lightness)
    }
  }

  enforceMonotonic(lightness, increasesWithLightness)

  let anchorShade: Shade | null = null
  const anchorColor = options.anchor ? normalizeColor(options.anchor) : null
  if (anchorColor) {
    const anchorL = oklchInfo(anchorColor, info.h).l
    anchorShade = SHADES.reduce((nearest, shade) =>
      Math.abs(lightness[shade] - anchorL) < Math.abs(lightness[nearest] - anchorL) ? shade : nearest,
    )
    lightness[anchorShade] = anchorL
    const anchorIndex = SHADES.indexOf(anchorShade)
    for (let index = anchorIndex - 1; index >= 0; index -= 1) {
      const current = SHADES[index]
      const next = SHADES[index + 1]
      lightness[current] = Math.max(
        lightness[current],
        lightness[next] + lightnessStep(lightness[next]),
        LIGHTNESS_FLOOR,
      )
    }
    for (let index = anchorIndex + 1; index < SHADES.length; index += 1) {
      const current = SHADES[index]
      const previous = SHADES[index - 1]
      lightness[current] = Math.min(
        lightness[current],
        lightness[previous] - lightnessStep(lightness[previous]),
      )
    }
  }

  const minPercent = options.minChromaPercent ?? 0.28
  const maxPercent = options.maxChromaPercent ?? 0.92
  const chromaByShade = {} as Record<Shade, number>

  for (const shade of SHADES) {
    const ratio = shadeRatio(map[shade], map)
    const percent = minPercent + (maxPercent - minPercent) * Math.sin(Math.PI * ratio)
    const hue = normalizeHue(info.h + (options.hueDrift ?? 0) * (ratio - 0.5))
    chromaByShade[shade] = contrastChroma[shade] ?? Math.max(
      options.minChroma ?? 0,
      gamutChroma(lightness[shade], hue) * percent * chromaScale,
    )
  }

  smoothAdjacentChroma(chromaByShade, anchorShade)

  const result = {} as Scale
  for (const shade of SHADES) {
    const ratio = shadeRatio(map[shade], map)
    const hue = normalizeHue(info.h + (options.hueDrift ?? 0) * (ratio - 0.5))
    const chroma = chromaByShade[shade]
    result[shade] = options.gamut === 'p3'
      ? p3FromOklch(lightness[shade], chroma, hue)
      : hexFromOklch(lightness[shade], chroma, hue)
  }

  if (anchorColor && anchorShade) result[anchorShade] = anchorColor

  return result
}

export function scaleTextColors(scale: Scale, mode: ContrastMode = 'wcag'): Record<Shade, string> {
  const result = {} as Record<Shade, string>
  for (const shade of SHADES) {
    result[shade] = readableTextColor(scale[shade], '#ffffff', '#111111', mode)
  }
  return result
}

export function applyScaleOverrides(
  scale: Scale,
  role: ScaleRole,
  config: PaletteConfig,
  build: (base: string) => Scale,
): Scale {
  const baseOverride = normalizeColor(config.overrides[`${role}.base`])
  const next = baseOverride ? build(baseOverride) : scale
  for (const shade of SHADES) {
    const override = normalizeColor(config.overrides[`${role}.${shade}`])
    if (override) next[shade] = override
  }
  return next
}
