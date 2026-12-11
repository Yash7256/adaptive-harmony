import {
  deltaEOkLab,
  hexFromOklch,
  normalizeColor,
  normalizeHue,
  oklchInfo,
  safeColor,
  shortestHueDistance,
} from './gamut'
import type { HarmonyMode, PaletteConfig, ScaleRole } from './types'

export const HARMONY_SHIFTS: Record<HarmonyMode, { secondary: number; accent: number }> = {
  analogous: { secondary: 30, accent: -30 },
  complementary: { secondary: 180, accent: 24 },
  triadic: { secondary: 120, accent: 240 },
  'split-complementary': { secondary: 150, accent: 210 },
  tetradic: { secondary: 90, accent: 180 },
  monochrome: { secondary: 0, accent: 0 },
}

const MIN_ROLE_SEPARATION = 0.08

function pushHueApart(candidate: string, primary: string, fallbackHue: number): string {
  let result = candidate
  let info = oklchInfo(result, fallbackHue)
  const distance = shortestHueDistance(oklchInfo(primary, fallbackHue).h, info.h)
  const direction = distance === 0 ? 1 : Math.sign(distance)

  for (let attempt = 0; attempt < 9; attempt += 1) {
    if (deltaEOkLab(primary, result) >= MIN_ROLE_SEPARATION) break
    info = { ...info, h: normalizeHue(info.h + direction * 10) }
    result = hexFromOklch(info.l, info.c, info.h)
  }

  return result
}

export function deriveBasesV2(config: PaletteConfig, seed = 0): Record<ScaleRole, string> {
  const rotation = seed * 37
  const primary = safeColor(config.baseColors.primary)
  const primaryHue = oklchInfo(primary).h
  const shifts = HARMONY_SHIFTS[config.harmonyMode]
  const chromaScale = config.harmonyMode === 'monochrome' ? 0.68 : 0.86

  const explicitSecondary = normalizeColor(config.baseColors.secondary)
  const explicitAccent = normalizeColor(config.baseColors.accent)

  const secondaryBase = explicitSecondary
    ? undefined
    : shiftBase(primary, shifts.secondary + rotation, chromaScale, -0.03, primaryHue)
  const accentBase = explicitAccent
    ? undefined
    : shiftBase(primary, shifts.accent - rotation, chromaScale * 1.08, 0.02, primaryHue)

  const secondary = explicitSecondary ?? (config.harmonyMode === 'monochrome'
    ? (secondaryBase as string)
    : pushHueApart(secondaryBase as string, primary, primaryHue))
  const accent = explicitAccent ?? (config.harmonyMode === 'monochrome'
    ? (accentBase as string)
    : pushHueApart(accentBase as string, primary, primaryHue))
  const neutralInfo = oklchInfo(primary, primaryHue)
  const neutral = hexFromOklch(
    neutralInfo.l,
    Math.min(neutralInfo.c, 0.02),
    normalizeHue(primaryHue + rotation * 0.35),
  )

  return { primary, secondary, accent, neutral }
}

function shiftBase(
  color: string,
  hueDelta: number,
  chromaScale: number,
  lightnessDelta: number,
  fallbackHue: number,
): string {
  const info = oklchInfo(color, fallbackHue)
  return hexFromOklch(
    info.l + lightnessDelta,
    info.c * chromaScale,
    normalizeHue(info.h + hueDelta),
  )
}
