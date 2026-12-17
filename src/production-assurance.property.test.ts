import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  convertColorSpace,
  deltaEOkLab,
  diagnoseContrastPairs,
  exportPalette,
  formatColorValue,
  generateIntelligentPalette,
  generatePalette,
  hexFromOklch,
  isInGamut,
  isInP3Gamut,
  maxChroma,
  normalizeColor,
  oklchInfo,
  p3FromOklch,
  parseColor,
  parseColorValue,
  parseConfig,
  PaletteEngineError,
  SHADES,
  type HarmonyMode,
  type PaletteConfig,
} from './index'

const PROPERTY_SEED = 20261217
const harmonies: HarmonyMode[] = ['analogous', 'complementary', 'triadic', 'split-complementary', 'tetradic', 'monochrome']
const hex = fc.oneof(
  fc.stringMatching(/^[0-9a-f]{3}$/).map((value) => `#${value}`),
  fc.stringMatching(/^[0-9a-f]{6}$/).map((value) => `#${value}`),
)
const hue = fc.integer({ min: -1080, max: 1080 })
const oklch = fc.record({
  l: fc.integer({ min: 0, max: 1000 }).map((value) => value / 1000),
  c: fc.integer({ min: 0, max: 600 }).map((value) => value / 1000),
  h: hue,
})

function configFor(input: {
  primary: string
  harmony: HarmonyMode
  overrides?: Record<string, string>
  lightOverrides?: Record<string, string>
  darkOverrides?: Record<string, string>
}): PaletteConfig {
  return {
    schemaVersion: 1,
    engineVersion: 2,
    baseColors: { primary: input.primary, secondary: null, accent: null },
    harmonyMode: input.harmony,
    overrides: input.overrides ?? {},
    locks: [],
    themeModes: { light: true, dark: true },
    neutralTint: 'warm',
    extensions: {
      colorEngineVersion: 2,
      ...(input.lightOverrides || input.darkOverrides
        ? { themeOverrides: { light: input.lightOverrides ?? {}, dark: input.darkOverrides ?? {} } }
        : {}),
    },
  }
}

function assertValidPalette(palette: ReturnType<typeof generatePalette>, input: string): void {
  expect(palette.engineVersion, input).toBe(2)
  for (const role of ['primary', 'secondary', 'accent', 'neutral'] as const) {
    for (const shade of SHADES) {
      const value = palette[role][shade]
      expect(value, `${input} ${role}.${shade}`).toMatch(/^#[\da-f]{6}$/i)
      expect(isInGamut(value), `${input} ${role}.${shade} gamut`).toBe(true)
      expect(Number.isFinite(oklchInfo(value).l), `${input} ${role}.${shade} finite`).toBe(true)
    }
  }
  for (const name of ['success', 'warning', 'error', 'info'] as const) {
    expect(palette.semantic[name], `${input} semantic.${name}`).toMatch(/^#[\da-f]{6}$/i)
    expect(isInGamut(palette.semantic[name]), `${input} semantic.${name} gamut`).toBe(true)
  }
  expect(palette.meta.background, `${input} background`).toMatch(/^#[\da-f]{6}$/i)
  expect(palette.meta.surface, `${input} surface`).toMatch(/^#[\da-f]{6}$/i)
}

describe('production assurance property coverage', () => {
  it('parses and round-trips valid HEX, RGB, HSL, and OKLCH input', () => {
    const channels = fc.tuple(fc.integer({ min: 0, max: 255 }), fc.integer({ min: 0, max: 255 }), fc.integer({ min: 0, max: 255 }))
    const rgb = channels.map(([r, g, b]) => `rgb(${r}, ${g}, ${b})`)
    const hsl = fc.tuple(hue, fc.integer({ min: 0, max: 100 }), fc.integer({ min: 0, max: 100 }))
      .map(([h, s, l]) => `hsl(${h}, ${s}%, ${l}%)`)

    fc.assert(fc.property(fc.oneof(hex, rgb, hsl, oklch.map(({ l, c, h }) => `oklch(${l} ${c} ${h})`)), (input) => {
      const parsed = parseColorValue(input, input.startsWith('#') ? 'hex' : input.startsWith('rgb') ? 'rgb' : input.startsWith('hsl') ? 'hsl' : 'oklch')
      expect(parsed, input).toMatch(/^#[\da-f]{6}$/i)
      expect(parseColor(parsed!), input).not.toBeNull()
      const serialized = formatColorValue(parsed!, 'oklch')
      const roundTripped = parseColorValue(serialized, 'oklch')
      expect(roundTripped, `${input} → ${serialized}`).not.toBeNull()
      // OKLCH serialization deliberately rounds L/C to four decimals and hue
      // to one decimal; allow the documented precision after HEX quantization.
      expect(deltaEOkLab(parsed!, roundTripped!), `${input} round-trip`).toBeLessThan(0.006)
      expect(normalizeColor(parsed!), input).toBe(parsed!.toLowerCase())
    }), { seed: PROPERTY_SEED, numRuns: 120, verbose: 2 })
  })

  it('maps finite OKLCH boundaries deterministically into the requested gamuts', () => {
    fc.assert(fc.property(oklch, ({ l, c, h }) => {
      const srgb = hexFromOklch(l, c, h)
      const p3 = p3FromOklch(l, c, h)
      expect(srgb).toBe(hexFromOklch(l, c, h))
      expect(isInGamut(srgb)).toBe(true)
      expect(p3).toBe(p3FromOklch(l, c, h))
      expect(isInP3Gamut(p3)).toBe(true)
      expect(Number.isFinite(maxChroma(l, h))).toBe(true)
      const roundTrip = convertColorSpace(srgb, 'srgb', 'oklch')
      expect(roundTrip).not.toBeNull()
      expect(parseColor(roundTrip!)).not.toBeNull()
    }), { seed: PROPERTY_SEED + 1, numRuns: 100, verbose: 2 })

    const boundaryCases = [
      { l: 0, c: 0, h: -1 },
      { l: 0.001, c: 0.6, h: 0 },
      { l: 0.5, c: 0.4, h: 359 },
      { l: 0.5, c: 0.6, h: 360 },
      { l: 0.999, c: 0.6, h: 720 },
      { l: 1, c: 0, h: 1080 },
    ]
    for (const { l, c, h } of boundaryCases) {
      const srgb = hexFromOklch(l, c, h)
      const p3 = p3FromOklch(l, c, h)
      expect(isInGamut(srgb), `${l}/${c}/${h} sRGB boundary`).toBe(true)
      expect(isInP3Gamut(p3), `${l}/${c}/${h} P3 boundary`).toBe(true)
      expect(srgb).toBe(hexFromOklch(l, c, h))
      expect(p3).toBe(p3FromOklch(l, c, h))
    }
    for (const input of ['#000', '#fff', '#010101', '#fefefe', '#ff00ff']) {
      expect(parseColorValue(input, 'hex'), `${input} boundary HEX`).not.toBeNull()
    }
  })

  it('retains the shrunk near-black HSL hue-wrap counterexample', () => {
    const parsed = parseColorValue('hsl(955, 97%, 1%)', 'hsl')
    expect(parsed).not.toBeNull()
    expect(parsed).toMatch(/^#[\da-f]{6}$/i)
    expect(parseColorValue(formatColorValue(parsed!, 'oklch'), 'oklch')).not.toBeNull()
  })

  it('generates deterministic valid light and dark palettes across all harmonies and seeds', () => {
    const overrideKeys = ['primary.600', 'secondary.300', 'accent.800', 'neutral.100', 'semantic.success.base', 'semantic.info.base']
    const overrides = fc.dictionary(fc.constantFrom(...overrideKeys), hex.map((value) => normalizeColor(value)!), { maxKeys: 3 })
    const input = fc.record({
      primary: hex.map((value) => normalizeColor(value)!),
      harmony: fc.constantFrom(...harmonies),
      seed: fc.integer({ min: 0, max: 0xffff_ffff }),
      overrides,
    })

    fc.assert(fc.property(input, ({ primary, harmony, seed, overrides: selectedOverrides }) => {
      const config = configFor({ primary, harmony, overrides: selectedOverrides })
      for (const mode of ['light', 'dark'] as const) {
        const generated = generatePalette(config, seed, mode)
        expect(generated).toEqual(generatePalette(config, seed, mode))
        assertValidPalette(generated, `${harmony}/${mode}/${primary}/seed=${seed}`)
        const beforeExport = structuredClone(generated)
        for (const format of ['css', 'tailwind-v4', 'dtcg', 'figma'] as const) {
          const output = exportPalette(generated, format)
          expect(output.length, `${format} ${harmony}/${mode}`).toBeGreaterThan(0)
          expect(output).not.toMatch(/(?:undefined|NaN)/)
          if (format === 'dtcg' || format === 'figma') expect(() => JSON.parse(output)).not.toThrow()
        }
        expect(generated).toEqual(beforeExport)
        for (const [key, value] of Object.entries(selectedOverrides)) {
          if (key.startsWith('semantic.')) expect(generated.semantic[key.split('.')[1] as 'success'].toLowerCase()).toBe(value.toLowerCase())
          else {
            const [role, shade] = key.split('.') as ['primary' | 'secondary' | 'accent' | 'neutral', string]
            expect(generated[role][Number(shade) as typeof SHADES[number]], `${harmony}/${mode}/${key}`).toBe(value.toLowerCase())
          }
        }
      }
    }), { seed: PROPERTY_SEED + 2, numRuns: 75, verbose: 2 })
  })

  it('applies light overrides only to the light theme', () => {
    fc.assert(fc.property(hex, fc.constantFrom(...harmonies), (color, harmony) => {
      const selected = normalizeColor(color)!
      const base = configFor({ primary: '#3a71c1', harmony })
      const actual = configFor({ primary: '#3a71c1', harmony, lightOverrides: { 'primary.600': selected } })
      expect(generatePalette(actual, 19, 'light').primary[600]).toBe(selected)
      expect(generatePalette(actual, 19, 'dark')).toEqual(generatePalette(base, 19, 'dark'))
      expect(generatePalette(actual, 19, 'light').accent[500]).toBe(generatePalette(base, 19, 'light').accent[500])
    }), { seed: PROPERTY_SEED + 3, numRuns: 60, verbose: 2 })
  })

  it('applies dark overrides only to the dark theme', () => {
    fc.assert(fc.property(hex, fc.constantFrom(...harmonies), (color, harmony) => {
      const selected = normalizeColor(color)!
      const base = configFor({ primary: '#3a71c1', harmony })
      const actual = configFor({ primary: '#3a71c1', harmony, darkOverrides: { 'primary.600': selected } })
      expect(generatePalette(actual, 19, 'dark').primary[600]).toBe(selected)
      expect(generatePalette(actual, 19, 'light')).toEqual(generatePalette(base, 19, 'light'))
      expect(generatePalette(actual, 19, 'dark').accent[500]).toBe(generatePalette(base, 19, 'dark').accent[500])
    }), { seed: PROPERTY_SEED + 4, numRuns: 60, verbose: 2 })
  })

  it('keeps distinct light and dark values for the same override path', () => {
    fc.assert(fc.property(hex, hex, fc.constantFrom(...harmonies), (light, dark, harmony) => {
      const lightColor = normalizeColor(light)!
      const darkColor = normalizeColor(dark)!
      const config = configFor({ primary: '#3a71c1', harmony, lightOverrides: { 'secondary.300': lightColor }, darkOverrides: { 'secondary.300': darkColor } })
      expect(generatePalette(config, 19, 'light').secondary[300]).toBe(lightColor)
      expect(generatePalette(config, 19, 'dark').secondary[300]).toBe(darkColor)
    }), { seed: PROPERTY_SEED + 5, numRuns: 60, verbose: 2 })
  })

  it('gives global overrides precedence over theme-specific values', () => {
    fc.assert(fc.property(hex, hex, hex, fc.constantFrom(...harmonies), (global, light, dark, harmony) => {
      const globalColor = normalizeColor(global)!
      const config = configFor({
        primary: '#3a71c1', harmony,
        overrides: { 'primary.600': globalColor, 'semantic.success.base': globalColor },
        lightOverrides: { 'primary.600': normalizeColor(light)!, 'semantic.success.base': normalizeColor(light)! },
        darkOverrides: { 'primary.600': normalizeColor(dark)!, 'semantic.success.base': normalizeColor(dark)! },
      })
      for (const mode of ['light', 'dark'] as const) {
        const generated = generatePalette(config, 19, mode)
        expect(generated.primary[600]).toBe(globalColor)
        expect(generated.semantic.success).toBe(globalColor)
      }
    }), { seed: PROPERTY_SEED + 6, numRuns: 80, verbose: 2 })
  })

  it('rebuilds a role scale from its explicit manual base override', () => {
    fc.assert(fc.property(hex, hex, fc.constantFrom(...harmonies), (primary, manualBase, harmony) => {
      const baseColor = normalizeColor(primary)!
      const manualColor = normalizeColor(manualBase)!
      const config = configFor({
        primary: baseColor, harmony, overrides: { 'primary.base': manualColor },
        lightOverrides: { 'primary.700': '#112233' }, darkOverrides: { 'primary.700': '#445566' },
      })
      const rebuilt = configFor({ primary: baseColor, harmony, overrides: { 'primary.base': manualColor } })
      for (const mode of ['light', 'dark'] as const) {
        expect(generatePalette(config, 19, mode).primary).toEqual(generatePalette(rebuilt, 19, mode).primary)
      }
    }), { seed: PROPERTY_SEED + 7, numRuns: 50, verbose: 2 })
  })

  it('turns generated malformed theme overrides into stable diagnostics', () => {
    fc.assert(fc.property(fc.constantFrom('nope', '#12', 'rgb(0,0,0)'), fc.constantFrom('light', 'dark'), (badColor, theme) => {
      const raw = configFor({ primary: '#3a71c1', harmony: 'analogous' })
      raw.extensions = { colorEngineVersion: 2, themeOverrides: { [theme]: { 'primary.500': badColor } } }
      expect(() => parseConfig(raw)).toThrow(PaletteEngineError)
      try {
        parseConfig(raw)
      } catch (error) {
        expect(error).toMatchObject({ diagnostic: { code: 'PALETTE_INVALID_OVERRIDE', category: 'override-failure', tokenPath: `${theme}.primary.500` } })
      }
    }), { seed: PROPERTY_SEED + 8, numRuns: 20, verbose: 2 })
  })

  it('keeps valid but infeasible contrast constraints distinct from invalid input', () => {
    fc.assert(fc.property(hex, (primary) => {
      const config = configFor({ primary: normalizeColor(primary)!, harmony: 'analogous' })
      const generated = generatePalette(config, 0, 'light')
      const pair = diagnoseContrastPairs([{
        id: 'infeasible-aa', theme: 'light', foregroundToken: 'primary.500', foreground: generated.primary[500],
        backgroundToken: 'background', background: generated.meta.background, requirement: 'aaa-normal-text',
      }])[0]!
      expect(pair.value).toEqual(expect.any(Number))
      expect(pair.verificationState).toBe('verified')
      expect(pair.status).toBe(pair.value! >= 7 ? 'pass' : 'fail')
      expect(pair.status).not.toBe('invalid')

      const result = generateIntelligentPalette(config, { seed: 33, candidateCount: 2, constraints: { minimumTextContrast: 21 } })
      expect(result.status).toBe('no-valid-candidate')
      if (result.status !== 'no-valid-candidate') return
      expect(result.diagnostic).toMatchObject({
        code: 'PALETTE_CANDIDATES_REJECTED',
        category: 'candidate-failure',
        stage: 'selection',
        engineVersion: 2,
        candidateCount: 2,
        verificationState: 'verified',
        constraint: { name: 'minimumTextContrast', required: 21 },
      })
      expect(result.diagnostic.constraint?.actual).toEqual(expect.any(Number))
      expect(result.candidates.every(({ evaluation }) => !evaluation.passedConstraints)).toBe(true)
      expect(result.candidates.flatMap(({ evaluation }) => evaluation.diagnostics).some(({ diagnostic }) => diagnostic.kind === 'contrast' && diagnostic.diagnostic.status === 'invalid')).toBe(false)
    }), { seed: PROPERTY_SEED + 4, numRuns: 60, verbose: 2 })
  })
})
