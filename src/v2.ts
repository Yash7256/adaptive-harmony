import { DARK_SHADE_LIGHTNESS, darkSurfaces } from './dark'
import { deriveBasesV2 } from './harmony'
import { deriveNeutralV2 } from './neutral'
import { applyScaleOverrides, buildScale, LIGHT_SHADE_LIGHTNESS, scaleTextColors } from './scale'
import { generateSemanticV2 } from './semantic'
import { normalizeColor, oklchInfo, p3String, safeColor } from './gamut'
import type { GeneratedPalette, PaletteConfig, PaletteMode, ScaleRole } from './types'
import { SEMANTIC_NAMES, SHADES } from './types'
import { validateV2ThemeOverrides } from './config'
import { configFailureDiagnostic, PaletteEngineError } from './failures'

const SCALE_OVERRIDE_KEY = /^(?:primary|secondary|accent|neutral)\.(?:base|\d+)$/

function resolveV2Overrides(
  config: PaletteConfig,
  mode: PaletteMode,
): { scaleConfig: PaletteConfig; overrides: Record<string, string> } {
  const rawThemeOverrides = config.extensions?.['themeOverrides']
  const validationErrors = validateV2ThemeOverrides(rawThemeOverrides)
  if (validationErrors.length) throw new PaletteEngineError(configFailureDiagnostic(validationErrors, 2))
  const modeOverrides =
    rawThemeOverrides && typeof rawThemeOverrides === 'object' && !Array.isArray(rawThemeOverrides)
      ? (rawThemeOverrides as Record<string, unknown>)[mode]
      : undefined
  const themeMap: Record<string, string> = {}

  if (modeOverrides && typeof modeOverrides === 'object' && !Array.isArray(modeOverrides)) {
    for (const [key, value] of Object.entries(modeOverrides)) {
      // Role .base inside themeOverrides is a scalar alias, never a scale rebuild trigger.
      if (/^(?:primary|secondary|accent|neutral)\.base$/.test(key)) continue
      // When the user authored a manual {role}.base override, do not let materialized
      // theme shades overwrite the scale rebuilt from that manual base.
      const role = key.split('.')[0]
      if (role && SCALE_OVERRIDE_KEY.test(key) && `${role}.base` in config.overrides) continue
      // validateV2ThemeOverrides has checked the complete object before this
      // point; reaching an unnormalizable value indicates an invalid override.
      const normalized = normalizeColor(value)
      if (!normalized) {
        throw new PaletteEngineError(configFailureDiagnostic([`theme override ${mode}.${key} must be a hex color`], 2))
      }
      themeMap[key] = normalized
    }
  }

  const overrides = { ...themeMap, ...config.overrides }
  return {
    scaleConfig: { ...config, overrides },
    overrides,
  }
}

function generatePaletteV2Gamut(
  config: PaletteConfig,
  seed: number,
  mode: PaletteMode,
  gamut: 'srgb' | 'p3',
): GeneratedPalette {
  const { scaleConfig, overrides } = resolveV2Overrides(config, mode)
  const primaryBase = safeColor(config.baseColors.primary)
  const primaryHue = oklchInfo(primaryBase).h
  const bases = deriveBasesV2(config, seed)
  const neutralBase = deriveNeutralV2(primaryBase, config.neutralTint, seed)
  const dark = mode === 'dark' ? darkSurfaces(primaryBase) : null
  const background = normalizeColor(overrides['background.base']) ?? dark?.background ?? '#ffffff'
  const darkChroma = mode === 'dark' ? 0.85 : 1
  const contrastTargets = mode === 'dark' ? { 50: 4.5, 100: 3 } : { 500: 3, 600: 4.5 }

  const common = {
    background,
    mode,
    contrastMode: 'wcag' as const,
    gamut,
    lightnessMap: mode === 'dark' ? DARK_SHADE_LIGHTNESS : LIGHT_SHADE_LIGHTNESS,
    contrastTargets,
  }

  const builders: Record<ScaleRole, (base: string) => ReturnType<typeof buildScale>> = {
    primary: (base) =>
      buildScale(base, {
        ...common,
        anchor: base,
        chromaScale: darkChroma,
        minChromaPercent: 0.32,
        maxChromaPercent: 0.94,
        hueDrift: 5,
        fallbackHue: primaryHue,
      }),
    secondary: (base) =>
      buildScale(base, {
        ...common,
        chromaScale: 0.86 * darkChroma,
        minChromaPercent: 0.24,
        maxChromaPercent: 0.8,
        hueDrift: 6,
        fallbackHue: primaryHue,
      }),
    accent: (base) =>
      buildScale(base, {
        ...common,
        chromaScale: 1.04 * darkChroma,
        minChromaPercent: 0.34,
        maxChromaPercent: 0.98,
        hueDrift: 7,
        fallbackHue: primaryHue,
      }),
    neutral: (base) =>
      buildScale(base, {
        ...common,
        chromaScale: 0.34 * darkChroma,
        minChroma: 0.01,
        minChromaPercent: 0.05,
        maxChromaPercent: 0.14,
        hueDrift: 2,
        fallbackHue: primaryHue,
      }),
  }

  const generated = {
    primary: builders.primary(bases.primary),
    secondary: builders.secondary(bases.secondary),
    accent: builders.accent(bases.accent),
    neutral: builders.neutral(neutralBase),
  }

  const primary = applyScaleOverrides(generated.primary, 'primary', scaleConfig, builders.primary)
  const secondary = applyScaleOverrides(generated.secondary, 'secondary', scaleConfig, builders.secondary)
  const accent = applyScaleOverrides(generated.accent, 'accent', scaleConfig, builders.accent)
  const neutral = applyScaleOverrides(generated.neutral, 'neutral', scaleConfig, builders.neutral)

  const generatedSemantic = generateSemanticV2(config, seed, darkChroma)
  const semantic = {} as GeneratedPalette['semantic']
  for (const name of SEMANTIC_NAMES) {
    semantic[name] = normalizeColor(overrides[`semantic.${name}.base`]) ?? generatedSemantic[name]
  }

  return {
    engineVersion: 2,
    primary,
    secondary,
    accent,
    neutral,
    semantic,
    textOn: {
      primary: scaleTextColors(primary),
      secondary: scaleTextColors(secondary),
      accent: scaleTextColors(accent),
      neutral: scaleTextColors(neutral),
    },
    meta: {
      engineVersion: 2,
      mode,
      contrastMode: 'wcag',
      seed,
      background,
      surface: normalizeColor(overrides['surface.base']) ?? dark?.surface ?? neutral[50],
    },
  }
}

const displayP3Cache = new Map<string, string>()

function displayP3Value(value: string): string {
  if (value.startsWith('color(display-p3 ')) return value
  const key = value.toLowerCase()
  const cached = displayP3Cache.get(key)
  if (cached) return cached
  const converted = p3String(value) ?? value
  if (displayP3Cache.size >= 128) displayP3Cache.clear()
  displayP3Cache.set(key, converted)
  return converted
}

export function generatePaletteV2(config: PaletteConfig, seed = 0, mode: PaletteMode = 'light'): GeneratedPalette {
  const palette = generatePaletteV2Gamut(config, seed, mode, 'srgb')
  const p3 = generatePaletteV2Gamut(config, seed, mode, 'p3')
  const wideGamut: Record<string, string> = {}

  for (const role of ['primary', 'secondary', 'accent', 'neutral'] as const) {
    for (const shade of SHADES) {
      wideGamut[`--${role}-${shade}`] = displayP3Value(p3[role][shade])
      wideGamut[`--text-on-${role}-${shade}`] = displayP3Value(p3.textOn[role][shade])
    }
  }
  for (const name of SEMANTIC_NAMES) wideGamut[`--semantic-${name}`] = p3String(p3.semantic[name]) ?? p3.semantic[name]
  wideGamut['--background'] = p3String(p3.meta.background) ?? p3.meta.background
  wideGamut['--surface'] = p3String(p3.meta.surface) ?? p3.meta.surface

  return { ...palette, wideGamut }
}

export function generateDarkPalette(config: PaletteConfig, seed = 0): GeneratedPalette {
  return generatePaletteV2(config, seed, 'dark')
}
