import fc from 'fast-check'
import { inGamut, parse } from 'culori'
import { describe, expect, it } from 'vitest'
import {
  apca,
  generatePalette,
  isInGamut,
  oklchInfo,
  resolveEngineVersion,
  SHADES,
  SCALE_ROLES,
  wcagRatio,
  type PaletteConfig,
} from './index'
import hueStrip from './v2.hue-strip.golden.json'
import { hexFromOklch } from './gamut'
import { maxChroma, maxP3Chroma, p3FromOklch } from './gamut'

const arbitraryHex = fc.stringMatching(/^[0-9a-f]{6}$/).map((value) => `#${value}`)
const arbitraryConfig = arbitraryHex.map(
  (primary): PaletteConfig => ({
    schemaVersion: 1,
    engineVersion: 2,
    baseColors: { primary, secondary: null, accent: null },
    harmonyMode: 'analogous',
    overrides: {},
    locks: [],
    themeModes: { light: true, dark: true },
    neutralTint: 'warm',
  }),
)

function configFor(primary: string): PaletteConfig {
  return {
    schemaVersion: 1,
    engineVersion: 2,
    baseColors: { primary, secondary: null, accent: null },
    harmonyMode: 'analogous',
    overrides: {},
    locks: [],
    themeModes: { light: true, dark: true },
    neutralTint: 'warm',
  }
}

describe('Color Engine v2 properties', () => {
  it('preserves wider-than-sRGB OKLCH chroma in Display P3', () => {
    const lightness = 0.62
    const hue = 145
    const p3Chroma = maxP3Chroma(lightness, hue)
    const srgbChroma = maxChroma(lightness, hue)
    const generated = parse(p3FromOklch(lightness, p3Chroma, hue))

    expect(p3Chroma).toBeGreaterThan(srgbChroma + 0.001)
    expect(generated).not.toBeNull()
    expect(inGamut('p3')(generated!)).toBe(true)
  })

  it('always emits in-gamut sRGB colors', () => {
    fc.assert(
      fc.property(arbitraryConfig, (config) => {
        return (['light', 'dark'] as const).every((mode) => {
          const palette = generatePalette(config, 0, mode)
          return SCALE_ROLES.every((role) => SHADES.every((shade) => isInGamut(palette[role][shade])))
        })
      }),
      { numRuns: 80 },
    )
  })

  it('keeps lightness strictly monotonic across every scale', () => {
    fc.assert(
      fc.property(arbitraryConfig, (config) => {
        return (['light', 'dark'] as const).every((mode) => {
          const palette = generatePalette(config, 0, mode)
          return SCALE_ROLES.every((role) =>
            SHADES.every((shade, index) => {
              if (index === 0) return true
              const previous = oklchInfo(palette[role][SHADES[index - 1]]).l
              const current = oklchInfo(palette[role][shade]).l
              return previous > current
            }),
          )
        })
      }),
      { numRuns: 80 },
    )
  })

  it('keeps near-black dark ramps strictly monotonic after HEX quantization', () => {
    const palette = generatePalette(configFor('#043716'), 0, 'dark')
    for (const role of SCALE_ROLES) {
      const lightness = SHADES.map((shade) => oklchInfo(palette[role][shade]).l)
      expect(lightness.every((value, index) => index === 0 || lightness[index - 1] > value)).toBe(true)
    }
  })

  it('meets WCAG scale targets unless the exact anchor occupies that step', () => {
    fc.assert(
      fc.property(arbitraryHex, (primary) => {
        const config = configFor(primary)
        const palette = generatePalette(config)
        const anchorSteps = SHADES.filter((shade) => palette.primary[shade] === primary)

        if (!anchorSteps.includes(600)) {
          expect(wcagRatio(palette.primary[600], '#ffffff')).toBeGreaterThanOrEqual(4.45)
        }
        if (!anchorSteps.includes(500)) {
          expect(wcagRatio(palette.primary[500], '#ffffff')).toBeGreaterThanOrEqual(2.95)
        }
        if (!anchorSteps.includes(50) && !anchorSteps.includes(950)) {
          expect(wcagRatio(palette.primary[50], palette.primary[950])).toBeGreaterThanOrEqual(4.45)
        }
        return true
      }),
      { numRuns: 80 },
    )
  })

  it('is deterministic for a config and seed', () => {
    fc.assert(
      fc.property(arbitraryConfig, fc.nat(1000), (config, seed) => {
        expect(generatePalette(config, seed)).toEqual(generatePalette(config, seed))
        return true
      }),
      { numRuns: 40 },
    )
  })

  it('selects v2 for new configs and v1 for legacy configs', () => {
    expect(resolveEngineVersion(configFor('#ff6a00'))).toBe(2)
    const legacy = configFor('#ff6a00')
    delete legacy.engineVersion
    expect(resolveEngineVersion(legacy)).toBe(1)
    expect(generatePalette(legacy).engineVersion).toBe(1)
  })

  it('handles documented edge inputs', () => {
    for (const color of ['#FFFF00', '#0000FF', '#000000', '#FFFFFF', '#808080', '#010101']) {
      const palette = generatePalette(configFor(color))
      for (const role of SCALE_ROLES) {
        for (const shade of SHADES) {
          expect(isInGamut(palette[role][shade])).toBe(true)
          expect(Number.isFinite(oklchInfo(palette[role][shade]).l)).toBe(true)
        }
      }
    }
  })

  it('matches the frozen 360-hue strip', () => {
    const actual = Array.from({ length: 360 }, (_, hue) => {
      const base = hexFromOklch(0.62, 0.13, hue)
      return { hue, base, scale: generatePalette(configFor(base)).primary }
    })
    expect(actual).toEqual(hueStrip)
  })

  it('generates a dark palette with darker surfaces and reduced chroma', () => {
    const config = configFor('#ff6a00')
    const light = generatePalette(config)
    const dark = generatePalette(config, 0, 'dark')

    expect(dark.engineVersion).toBe(2)
    expect(dark.meta.mode).toBe('dark')
    expect(oklchInfo(dark.meta.background).l).toBeGreaterThanOrEqual(0.15)
    expect(oklchInfo(dark.meta.background).l).toBeLessThanOrEqual(0.2)
    expect(oklchInfo(dark.meta.surface).l).toBeGreaterThan(oklchInfo(dark.meta.background).l)
    expect(dark.primary[600]).not.toBe(light.primary[600])
    expect(oklchInfo(dark.primary[600]).c).toBeLessThan(oklchInfo(light.primary[600]).c)
    expect(wcagRatio(dark.primary[50], dark.meta.background)).toBeGreaterThanOrEqual(4.45)
    expect(wcagRatio(dark.primary[100], dark.meta.background)).toBeGreaterThanOrEqual(2.95)
  })

  it('exposes signed APCA values', () => {
    expect(apca('#000000', '#ffffff')).toBeGreaterThan(45)
    expect(apca('#ffffff', '#000000')).toBeLessThan(-45)
  })

  it('generates a full palette in under 10ms on average', () => {
    const config = configFor('#ff6a00')
    for (let index = 0; index < 10; index += 1) generatePalette(config)

    const started = performance.now()
    for (let index = 0; index < 50; index += 1) generatePalette(config)
    const average = (performance.now() - started) / 50
    expect(average).toBeLessThan(10)
  })
})

describe('All six harmony modes — v1 and v2', () => {
  const ALL_MODES = ['analogous', 'complementary', 'triadic', 'split-complementary', 'tetradic', 'monochrome'] as const
  const PRIMARY = '#f97316'
  const HEX_RE = /^#[0-9a-f]{6}$/i

  for (const harmonyMode of ALL_MODES) {
    it(`v1 ${harmonyMode}: all 11 primary shades are valid hex`, () => {
      const config: PaletteConfig = {
        schemaVersion: 1,
        baseColors: { primary: PRIMARY, secondary: null, accent: null },
        harmonyMode,
        overrides: {},
        locks: [],
        themeModes: { light: true, dark: true },
        neutralTint: 'warm',
      }
      const palette = generatePalette(config, 0)
      expect(palette.engineVersion).toBe(1)
      for (const shade of SHADES) {
        expect(palette.primary[shade], `primary.${shade}`).toMatch(HEX_RE)
        expect(palette.secondary[shade], `secondary.${shade}`).toMatch(HEX_RE)
        expect(palette.accent[shade], `accent.${shade}`).toMatch(HEX_RE)
        expect(Number.isFinite(oklchInfo(palette.primary[shade]).l), `primary.${shade} finite L`).toBe(true)
      }
    })

    it(`v2 ${harmonyMode}: all 11 primary shades are valid hex`, () => {
      const config: PaletteConfig = {
        schemaVersion: 1,
        engineVersion: 2,
        baseColors: { primary: PRIMARY, secondary: null, accent: null },
        harmonyMode,
        overrides: {},
        locks: [],
        themeModes: { light: true, dark: true },
        neutralTint: 'warm',
      }
      const palette = generatePalette(config, 0, 'light')
      expect(palette.engineVersion).toBe(2)
      for (const shade of SHADES) {
        expect(palette.primary[shade], `primary.${shade}`).toMatch(HEX_RE)
        expect(palette.secondary[shade], `secondary.${shade}`).toMatch(HEX_RE)
        expect(palette.accent[shade], `accent.${shade}`).toMatch(HEX_RE)
      }
    })

    it(`v2 ${harmonyMode}: secondary/accent are distinct from primary (non-monochrome)`, () => {
      if (harmonyMode === 'monochrome') return
      const config: PaletteConfig = {
        schemaVersion: 1,
        engineVersion: 2,
        baseColors: { primary: PRIMARY, secondary: null, accent: null },
        harmonyMode,
        overrides: {},
        locks: [],
        themeModes: { light: true, dark: true },
        neutralTint: 'warm',
      }
      const palette = generatePalette(config, 0, 'light')
      // Different harmony modes must produce different secondary hues.
      expect(palette.secondary[500]).not.toBe(palette.primary[500])
    })

    it(`v1 ${harmonyMode}: tetradic secondary is at ~90° from primary`, () => {
      if (harmonyMode !== 'tetradic') return
      const config: PaletteConfig = {
        schemaVersion: 1,
        baseColors: { primary: PRIMARY, secondary: null, accent: null },
        harmonyMode: 'tetradic',
        overrides: {},
        locks: [],
        themeModes: { light: true, dark: true },
        neutralTint: 'warm',
      }
      const palette = generatePalette(config, 0)
      const primaryHue = oklchInfo(PRIMARY).h
      const secondaryHue = oklchInfo(palette.secondary[500]).h
      const diff = Math.abs(((secondaryHue - primaryHue + 540) % 360) - 180)
      // secondary should be ~90° from primary (allow ±25° for chroma/lightness adjustments)
      expect(diff).toBeGreaterThan(55)
      expect(diff).toBeLessThan(125)
    })

    it(`v2 ${harmonyMode}: dark palette shades are all valid hex`, () => {
      const config: PaletteConfig = {
        schemaVersion: 1,
        engineVersion: 2,
        baseColors: { primary: PRIMARY, secondary: null, accent: null },
        harmonyMode,
        overrides: {},
        locks: [],
        themeModes: { light: true, dark: true },
        neutralTint: 'warm',
      }
      const dark = generatePalette(config, 0, 'dark')
      expect(dark.meta.mode).toBe('dark')
      for (const shade of SHADES) {
        expect(dark.primary[shade]).toMatch(HEX_RE)
        expect(dark.secondary[shade]).toMatch(HEX_RE)
      }
    })
  }
})
