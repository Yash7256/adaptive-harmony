import {
  hexFromOklch,
  normalizeColor,
  oklchInfo,
  safeColor,
} from '../color/color-space'
import { normalizeHue } from '../color/math'
import type { HarmonyMode, PaletteConfig, ScaleRole } from '../core/types'

export const HARMONY_SHIFTS: Record<HarmonyMode, { secondary: number; accent: number }> = {
  analogous: { secondary: 30, accent: -30 },
  complementary: { secondary: 180, accent: 24 },
  triadic: { secondary: 120, accent: 240 },
  'split-complementary': { secondary: 150, accent: 210 },
  tetradic: { secondary: 90, accent: 180 },
  monochrome: { secondary: 0, accent: 0 },
}

export function deriveBases(config: PaletteConfig, seed = 0): Record<ScaleRole, string> {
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

  const secondary = explicitSecondary ?? (secondaryBase as string)
  const accent = explicitAccent ?? (accentBase as string)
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
