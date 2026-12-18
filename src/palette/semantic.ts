import { converter, filterDeficiencyDeuter, filterDeficiencyProt, formatHex, type Color } from 'culori'
import { deltaEOkLab, hexFromOklch, oklchInfo, safeColor } from '../color/color-space'
import { clamp, normalizeHue, shortestHueDistance } from '../color/math'
import type { PaletteConfig, SemanticName } from '../core/types'
import { SEMANTIC_NAMES } from '../core/types'

const toRgb = converter('rgb')

export const SEMANTIC_HUES: Record<SemanticName, number> = {
  success: 150,
  warning: 88,
  error: 28,
  info: 255,
}

const MIN_DEFICIENCY_SEPARATION = 0.09

function isNearRed(hue: number): boolean {
  return hue >= 330 || hue <= 35
}

function isNearGreen(hue: number): boolean {
  return hue >= 110 && hue <= 180
}

function simulateDeltaE(success: string, error: string, filter: (color: Color) => Color): number {
  const successRgb = toRgb(success)
  const errorRgb = toRgb(error)
  if (!successRgb || !errorRgb) return 0
  const filteredSuccess = formatHex(filter(successRgb as Color))
  const filteredError = formatHex(filter(errorRgb as Color))
  return deltaEOkLab(filteredSuccess, filteredError)
}

export function semanticDeficiencyDeltaE(success: string, error: string): {
  protan: number
  deuter: number
} {
  return {
    protan: simulateDeltaE(success, error, filterDeficiencyProt()),
    deuter: simulateDeltaE(success, error, filterDeficiencyDeuter()),
  }
}

export function generateSemantic(config: PaletteConfig, seed = 0, chromaScale = 1): Record<SemanticName, string> {
  const primary = safeColor(config.baseColors.primary)
  const primaryInfo = oklchInfo(primary)
  const rotation = seed * 17
  const result = {} as Record<SemanticName, string>

  for (const name of SEMANTIC_NAMES) {
    const baseHue = SEMANTIC_HUES[name]
    const towardPrimary = shortestHueDistance(baseHue, primaryInfo.h)
    let nudge = Math.abs(towardPrimary) > 10 ? Math.sign(towardPrimary) * 8 : towardPrimary * 0.6

    if (isNearRed(primaryInfo.h) && name === 'error') nudge += 12
    if (isNearGreen(primaryInfo.h) && name === 'success') nudge += 10
    if (isNearGreen(primaryInfo.h) && name === 'error') nudge -= 10

    const lightness = clamp(primaryInfo.l - 0.04, 0.4, 0.66)
    const chroma = Math.max(0.1, primaryInfo.c * 0.86 * chromaScale)
    result[name] = hexFromOklch(lightness, chroma, normalizeHue(baseHue + nudge + rotation))
  }

  const { protan, deuter } = semanticDeficiencyDeltaE(result.success, result.error)
  if (Math.min(protan, deuter) < MIN_DEFICIENCY_SEPARATION) {
    const successInfo = oklchInfo(result.success)
    const errorInfo = oklchInfo(result.error)
    result.success = hexFromOklch(successInfo.l, successInfo.c, normalizeHue(successInfo.h + 12))
    result.error = hexFromOklch(errorInfo.l, errorInfo.c, normalizeHue(errorInfo.h - 12))
  }

  return result
}
