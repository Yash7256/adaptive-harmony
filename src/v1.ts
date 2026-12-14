import { clampChroma, converter, formatHex, parse, wcagContrast, type Color, type Oklch, type Rgb } from 'culori'
import type {
  GeneratedPalette,
  HarmonyMode,
  NeutralTint,
  PaletteConfig,
  Scale,
  ScaleRole,
  SemanticName,
  Shade,
} from './types'
import { SEMANTIC_NAMES, SHADES } from './types'

/**
 * Frozen v1 implementation. Do not refactor this file when changing v2;
 * `v1.golden.json` exists to detect accidental drift.
 */

const FALLBACK_COLOR = '#000000'
const SHADE_LIGHTNESS: Record<Shade, number> = {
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

const HARMONY_SHIFTS: Record<HarmonyMode, { secondary: number; accent: number }> = {
  analogous: { secondary: 30, accent: -30 },
  complementary: { secondary: 180, accent: 24 },
  triadic: { secondary: 120, accent: 240 },
  'split-complementary': { secondary: 150, accent: 210 },
  // tetradic was introduced with v2; this v1 fallback uses the same 90°/180°
  // offsets as the v2 definition so v1→v2 upgrades keep the same hue intent.
  tetradic: { secondary: 90, accent: 180 },
  monochrome: { secondary: 0, accent: 0 },
}

const SEMANTIC_HUES: Record<SemanticName, number> = {
  success: 150,
  warning: 88,
  error: 28,
  info: 255,
}

const toHsl = converter('hsl')
const toOklch = converter('oklch')
const toRgb = converter('rgb')

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function parseInput(value: string | null | undefined): Color | null {
  if (!value) return null
  const parsed = parse(value)
  return parsed ? (toRgb(parsed) as Color) : null
}

function normalizeColor(value: string | null | undefined): string | null {
  const color = parseInput(value)
  return color ? formatHex(color) : null
}

function safeColor(value: string | null | undefined): string {
  return normalizeColor(value) ?? FALLBACK_COLOR
}

function oklchOf(value: string): Oklch {
  return (toOklch(safeColor(value)) ?? { mode: 'oklch', l: 0.6, c: 0, h: 0 }) as Oklch
}

function hexFromOklch(l: number, c: number, h: number): string {
  const color = clampChroma({ mode: 'oklch', l: clamp(l, 0, 1), c: Math.max(0, c), h }, 'rgb')
  return formatHex(color)
}

function shiftedColor(value: string, hueDelta: number, chromaScale = 1, lightnessDelta = 0): string {
  const color = oklchOf(value)
  const hue = color.h ?? 0
  return hexFromOklch(
    (color.l ?? 0.6) + lightnessDelta,
    (color.c ?? 0.12) * chromaScale,
    hue + hueDelta,
  )
}

function scaleForV1(base: string, options: { chromaScale?: number; hueDrift?: number; tint?: NeutralTint } = {}): Scale {
  const color = oklchOf(base)
  const baseL = color.l ?? 0.6
  const baseC = color.c ?? 0.12
  const baseH = color.h ?? 0
  const chromaScale = options.chromaScale ?? 1
  const hueDrift = options.hueDrift ?? 0
  const tintHue = options.tint === 'cool' ? baseH + 180 : options.tint === 'neutral' ? baseH : 60

  const result = {} as Scale
  for (const shade of SHADES) {
    const target = SHADE_LIGHTNESS[shade]
    const ratio = (SHADE_LIGHTNESS[950] - target) / (SHADE_LIGHTNESS[950] - SHADE_LIGHTNESS[50])
    const bias = (baseL - 0.6) * (1 - Math.abs(ratio - 0.45) * 1.1)
    const l = options.tint ? target + bias * 0.35 : target + bias
    const c = options.tint
      ? baseC * chromaScale * (0.16 + 0.34 * Math.sin(Math.PI * ratio))
      : baseC * chromaScale * (0.24 + 0.76 * Math.sin(Math.PI * ratio))
    const h = options.tint ? tintHue : baseH + hueDrift * (ratio - 0.5)
    result[shade] = hexFromOklch(l, c, h)
  }
  return result
}

export function deriveBasesV1(config: PaletteConfig, seed = 0): Record<ScaleRole, string> {
  const rotation = seed * 37
  const primary = rotation === 0 ? safeColor(config.baseColors.primary) : shiftedColor(config.baseColors.primary, rotation)
  const shifts = HARMONY_SHIFTS[config.harmonyMode]
  const secondary =
    normalizeColor(config.baseColors.secondary) ??
    shiftedColor(primary, shifts.secondary + rotation, config.harmonyMode === 'monochrome' ? 0.55 : 0.82, -0.04)
  const accent =
    normalizeColor(config.baseColors.accent) ??
    shiftedColor(primary, shifts.accent - rotation, config.harmonyMode === 'monochrome' ? 0.72 : 0.95, 0.03)
  const neutral = shiftedColor(primary, rotation, 1, 0)
  return { primary, secondary, accent, neutral }
}

function applyScaleOverridesV1(scale: Scale, role: ScaleRole, config: PaletteConfig): Scale {
  const baseOverride = normalizeColor(config.overrides[`${role}.base`])
  const next = baseOverride ? scaleForV1(baseOverride) : scale
  for (const shade of SHADES) {
    const override = normalizeColor(config.overrides[`${role}.${shade}`])
    if (override) next[shade] = override
  }
  return next
}

function semanticBasesV1(config: PaletteConfig, seed = 0): Record<SemanticName, string> {
  const primary = oklchOf(safeColor(config.baseColors.primary))
  const rotation = seed * 17
  const result = {} as Record<SemanticName, string>
  for (const name of SEMANTIC_NAMES) {
    const hue = SEMANTIC_HUES[name]
    result[name] = hexFromOklch(
      clamp((primary.l ?? 0.6) - 0.05, 0.38, 0.68),
      Math.max(0.1, (primary.c ?? 0.12) * 0.9),
      hue + rotation,
    )
  }
  return result
}

function v1TextOn(scale: Scale): Record<Shade, string> {
  const result = {} as Record<Shade, string>
  for (const shade of SHADES) {
    const background = scale[shade]
    const light = wcagContrast('#ffffff', background) ?? 0
    const dark = wcagContrast('#111111', background) ?? 0
    result[shade] = light >= dark ? '#ffffff' : '#111111'
  }
  return result
}

export function generatePaletteV1(config: PaletteConfig, seed = 0): GeneratedPalette {
  const bases = deriveBasesV1(config, seed)
  const semantic = semanticBasesV1(config, seed)

  const primary = applyScaleOverridesV1(scaleForV1(bases.primary), 'primary', config)
  const secondary = applyScaleOverridesV1(
    scaleForV1(bases.secondary, { hueDrift: -5, chromaScale: 0.9 }),
    'secondary',
    config,
  )
  const accent = applyScaleOverridesV1(
    scaleForV1(bases.accent, { hueDrift: 5, chromaScale: 1.05 }),
    'accent',
    config,
  )
  const neutral = applyScaleOverridesV1(
    scaleForV1(bases.neutral, { chromaScale: 0.28, tint: config.neutralTint }),
    'neutral',
    config,
  )

  return {
    engineVersion: 1,
    primary,
    secondary,
    accent,
    neutral,
    semantic: {
      success: normalizeColor(config.overrides['semantic.success.base']) ?? semantic.success,
      warning: normalizeColor(config.overrides['semantic.warning.base']) ?? semantic.warning,
      error: normalizeColor(config.overrides['semantic.error.base']) ?? semantic.error,
      info: normalizeColor(config.overrides['semantic.info.base']) ?? semantic.info,
    },
    textOn: {
      primary: v1TextOn(primary),
      secondary: v1TextOn(secondary),
      accent: v1TextOn(accent),
      neutral: v1TextOn(neutral),
    },
    meta: {
      engineVersion: 1,
      mode: 'light',
      contrastMode: 'wcag',
      seed,
      background: '#ffffff',
      surface: neutral[50],
    },
  }
}

export function toOklchValuesV1(value: string): { l: number; c: number; h: number } {
  const color = oklchOf(value)
  return { l: color.l ?? 0.6, c: color.c ?? 0, h: color.h ?? 0 }
}

export function fromOklchValuesV1(values: { l: number; c: number; h: number }): string {
  return hexFromOklch(values.l, values.c, values.h)
}

export function formatColorValueV1(value: string, format: 'hex' | 'rgb' | 'hsl' | 'oklch'): string {
  const color = (parseInput(value) ?? toRgb(FALLBACK_COLOR)) as Rgb
  const round = (number: number, decimals = 0) => {
    const factor = 10 ** decimals
    return Math.round(number * factor) / factor
  }
  switch (format) {
    case 'hex':
      return formatHex(color).toUpperCase()
    case 'rgb':
      return `rgb(${Math.round(color.r * 255)}, ${Math.round(color.g * 255)}, ${Math.round(color.b * 255)})`
    case 'hsl': {
      const hsl = toHsl(color)
      return `hsl(${round(hsl?.h ?? 0, 1)}, ${round((hsl?.s ?? 0) * 100, 1)}%, ${round((hsl?.l ?? 0) * 100, 1)}%)`
    }
    case 'oklch': {
      const oklch = toOklch(color)
      return `oklch(${round(oklch.l ?? 0, 4)} ${round(oklch.c ?? 0, 4)} ${round(oklch.h ?? 0, 1)})`
    }
  }
}
