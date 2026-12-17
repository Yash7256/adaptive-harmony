import { converter, wcagContrast } from 'culori'
import { hexFromOklch, normalizeHue, parseColor, safeColor } from './gamut'
import type {
  ColorSelection,
  ContrastCheck,
  ContrastMode,
  ContrastSuggestion,
  GeneratedPalette,
  ScaleRole,
  Shade,
} from './types'
import { SHADES } from './types'

const toRgb = converter('rgb')
const APCA_OFFSET = 0.027
const APCA_SCALE = 1.14
const APCA_THRESHOLD = 45

function linearChannel(channel: number): number {
  const value = Math.min(1, Math.max(0, channel))
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
}

export function relativeLuminance(value: string): number {
  if (!parseColor(value)) throw new TypeError('Contrast color must be valid.')
  const rgb = toRgb(safeColor(value))
  if (!rgb) throw new TypeError('Contrast color must be valid.')
  return (
    0.2126 * linearChannel(rgb.r ?? 0) +
    0.7152 * linearChannel(rgb.g ?? 0) +
    0.0722 * linearChannel(rgb.b ?? 0)
  )
}

export function wcagRatio(foreground: string, background: string): number {
  if (!parseColor(foreground) || !parseColor(background)) {
    throw new TypeError('Contrast foreground and background colors must be valid.')
  }
  const ratio = wcagContrast(safeColor(foreground), safeColor(background))
  if (typeof ratio !== 'number' || !Number.isFinite(ratio)) {
    throw new TypeError('Contrast ratio could not be calculated for the supplied colors.')
  }
  return ratio
}

/** Signed APCA Lc value. Positive means the foreground is lighter than the background. */
export function apca(background: string, foreground: string): number {
  const foregroundY = relativeLuminance(foreground)
  const backgroundY = relativeLuminance(background)
  const sapc =
    APCA_SCALE * Math.pow(foregroundY, 0.56) - APCA_SCALE * Math.pow(backgroundY, 0.65)
  const magnitude = (Math.abs(sapc) - APCA_OFFSET) * 100
  if (magnitude < 0.1) return 0
  return sapc >= 0 ? magnitude : -magnitude
}

export function contrastValue(foreground: string, background: string, mode: ContrastMode = 'wcag'): number {
  return mode === 'apca' ? Math.abs(apca(background, foreground)) : wcagRatio(foreground, background)
}

export function contrastRatio(foreground: string, background: string, mode: ContrastMode = 'wcag'): number {
  return contrastValue(foreground, background, mode)
}

export function contrastPasses(value: number, mode: ContrastMode): boolean {
  return mode === 'apca' ? value >= APCA_THRESHOLD : value >= 4.5
}

export function contrastCheck(
  label: string,
  foreground: string,
  background: string,
  mode: ContrastMode = 'wcag',
): ContrastCheck {
  const value = contrastValue(foreground, background, mode)
  return {
    label,
    foreground,
    background,
    ratio: value,
    mode,
    passesAA: contrastPasses(value, mode),
  }
}

/**
 * Finds an OKLCH lightness that reaches the requested contrast while holding
 * hue and requested chroma. Chroma is still gamut-fitted inside `hexFromOklch`.
 */
export function solveLightness(
  target: number,
  background: string,
  hue: number,
  chroma: number,
  mode: ContrastMode = 'wcag',
): number {
  const safeHue = normalizeHue(hue)
  const valueAt = (lightness: number) =>
    contrastValue(hexFromOklch(lightness, chroma, safeHue), background, mode)

  const lowValue = valueAt(0)
  const highValue = valueAt(1)
  const increasesWithLightness = highValue >= lowValue

  if (increasesWithLightness ? highValue < target : lowValue < target) {
    return increasesWithLightness ? 1 : 0
  }

  let low = 0
  let high = 1
  for (let index = 0; index < 36; index += 1) {
    const middle = (low + high) / 2
    const passes = valueAt(middle) >= target
    if (increasesWithLightness) {
      if (passes) high = middle
      else low = middle
    } else if (passes) {
      low = middle
    } else {
      high = middle
    }
  }

  return increasesWithLightness ? high : low
}

export function readableTextColor(
  background: string,
  light: string,
  dark: string,
  mode: ContrastMode = 'wcag',
): string {
  return contrastValue(light, background, mode) >= contrastValue(dark, background, mode) ? light : dark
}

export function suggestFix(
  selection: ColorSelection,
  palette: GeneratedPalette,
  background: string,
  currentColor: string,
  mode: ContrastMode = 'wcag',
): ContrastSuggestion {
  const candidates: { color: string; label: string; overrideKey: string }[] = []

  if (selection.role.startsWith('semantic.')) {
    candidates.push({
      color: currentColor,
      label: 'Current color',
      overrideKey: `${selection.role}.base`,
    })
  } else {
    const role = selection.role as ScaleRole
    for (const shade of SHADES as readonly Shade[]) {
      candidates.push({
        color: palette[role][shade],
        label: `${role} ${shade}`,
        overrideKey: `${role}.${shade}`,
      })
    }
  }

  candidates.push(
    { color: palette.neutral[50], label: 'Neutral 50', overrideKey: 'neutral.50' },
    { color: palette.neutral[950], label: 'Neutral 950', overrideKey: 'neutral.950' },
  )

  return candidates
    .map((candidate) => ({ ...candidate, ratio: contrastValue(candidate.color, background, mode) }))
    .sort((a, b) => b.ratio - a.ratio)[0]
}
