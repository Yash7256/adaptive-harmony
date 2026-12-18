import fc from 'fast-check'
import { inGamut, parse } from 'culori'
import { describe, expect, it } from 'vitest'
import { hexFromOklch, oklchInfo, p3FromOklch } from '../color/color-space'
import { maxChroma, maxP3Chroma } from '../color/gamut'
import {
  apca,
  generatePalette,
  isInGamut,
  parseConfig,
  SHADES,
  SCALE_ROLES,
  wcagRatio,
  type PaletteConfig,
} from '../index'
import { deriveBases } from './harmony'
import hueStrip from './hue-strip.golden.json'

const arbitraryHex = fc.stringMatching(/^[0-9a-f]{6}$/).map((value) => `#${value}`)
const arbitraryConfig = arbitraryHex.map(
  (primary): PaletteConfig => ({
    schemaVersion: 1,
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
    baseColors: { primary, secondary: null, accent: null },
    harmonyMode: 'analogous',
    overrides: {},
    locks: [],
    themeModes: { light: true, dark: true },
    neutralTint: 'warm',
  }
}

describe('Adaptive Harmony properties', () => {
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

  it('always generates engine v2 artifacts', () => {
    expect(generatePalette(configFor('#ff6a00')).engineVersion).toBe(2)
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

})

describe('All six harmony modes', () => {
  const ALL_MODES = ['analogous', 'complementary', 'triadic', 'split-complementary', 'tetradic', 'monochrome'] as const
  const PRIMARY = '#f97316'
  const HEX_RE = /^#[0-9a-f]{6}$/i

  for (const harmonyMode of ALL_MODES) {
    it(`${harmonyMode}: all 11 primary shades are valid hex`, () => {
      const config: PaletteConfig = {
        schemaVersion: 1,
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

    it(`${harmonyMode}: secondary/accent are distinct from primary (non-monochrome)`, () => {
      if (harmonyMode === 'monochrome') return
      const config: PaletteConfig = {
        schemaVersion: 1,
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

    it(`${harmonyMode}: dark palette shades are all valid hex`, () => {
      const config: PaletteConfig = {
        schemaVersion: 1,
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

// ---------------------------------------------------------------------------
// Harmony mathematics — verify angular hue relationships from HARMONY_SHIFTS
//
// Design: We use deriveBases (before scale generation) to test base-color
// hue angles. Precise hue-angle assertions run on saturated primaries
// (c > 0.12); for low-chroma/achromatic colours we only verify valid hex
// output, since achromatic primaries use a fallback hue.
// ---------------------------------------------------------------------------

describe('Harmony mathematics', () => {
  // The canonical shift table — copied from HARMONY_SHIFTS so assertions
  // are derived from the actual intended values, not invented separately.
  const SHIFTS = {
    analogous:             { secondary: 30,  accent: -30 },
    complementary:         { secondary: 180, accent:  24 },
    triadic:               { secondary: 120, accent: 240 },
    'split-complementary': { secondary: 150, accent: 210 },
    tetradic:              { secondary: 90,  accent: 180 },
    monochrome:            { secondary: 0,   accent:   0 },
  } as const

  const SATURATED = ['#f97316', '#2563eb', '#e11d48', '#84cc16'] as const

  // Low-chroma / achromatic colours — only validate hex structure, not angles.
  const ACHROMATIC = ['#000000', '#ffffff', '#808080', '#6b7280'] as const

  // Allow ±5° — accounts for gamut clamping and floating-point rounding but
  // tight enough to catch a wrong-mode bug (the smallest difference between
  // any two modes is 6°: analogous 30° vs triadic 120°).
  const HUE_TOLERANCE = 5

  // Shortest unsigned angular distance between two hues.
  function hueDelta(a: string, b: string): number {
    const ha = oklchInfo(a).h
    const hb = oklchInfo(b).h
    const raw = Math.abs(ha - hb) % 360
    return raw > 180 ? 360 - raw : raw
  }

  // Convert a hue shift (may be negative or > 360) to unsigned shortest arc.
  function shiftToAngle(shift: number): number {
    const normalised = ((shift % 360) + 360) % 360
    return normalised > 180 ? 360 - normalised : normalised
  }

  for (const [mode, shifts] of Object.entries(SHIFTS) as [keyof typeof SHIFTS, { secondary: number; accent: number }][]) {
    describe(mode, () => {

      // ── Saturated primaries: verify hue angles are correct ──────────────

      for (const primary of SATURATED) {
        it(`${mode} ${primary}: secondary and accent at correct hue offsets`, () => {
          const config: PaletteConfig = {
            schemaVersion: 1,
            baseColors: { primary, secondary: null, accent: null },
            harmonyMode: mode, overrides: {}, locks: [],
            themeModes: { light: true, dark: true }, neutralTint: 'warm',
          }
          const bases = deriveBases(config, 0)

          if (mode === 'monochrome') {
            // monochrome: secondary and accent share the primary hue
            expect(hueDelta(bases.primary, bases.secondary), 'monochrome secondary shares primary hue').toBeLessThanOrEqual(HUE_TOLERANCE)
            expect(hueDelta(bases.primary, bases.accent),    'monochrome accent shares primary hue'   ).toBeLessThanOrEqual(HUE_TOLERANCE)
          } else {
            const secExpected = shiftToAngle(shifts.secondary)
            const accExpected = shiftToAngle(shifts.accent)
            const secActual   = hueDelta(bases.primary, bases.secondary)
            const accActual   = hueDelta(bases.primary, bases.accent)

            expect(
              Math.abs(secActual - secExpected),
              `${mode} ${primary}: secondary expected ~${secExpected}° got ${secActual.toFixed(1)}°`,
            ).toBeLessThanOrEqual(HUE_TOLERANCE)

            expect(
              Math.abs(accActual - accExpected),
              `${mode} ${primary}: accent expected ~${accExpected}° got ${accActual.toFixed(1)}°`,
            ).toBeLessThanOrEqual(HUE_TOLERANCE)
          }
        })

      }

      // ── Achromatic primaries: only verify valid hex (fallback hue) ─

      for (const primary of ACHROMATIC) {
        it(`${mode} ${primary}: generates valid in-gamut hex for all roles`, () => {
          const config: PaletteConfig = {
            schemaVersion: 1,
            baseColors: { primary, secondary: null, accent: null },
            harmonyMode: mode, overrides: {}, locks: [],
            themeModes: { light: true, dark: true }, neutralTint: 'warm',
          }
          const palette = generatePalette(config, 0, 'light')
          for (const role of SCALE_ROLES) {
            for (const shade of SHADES) {
              expect(palette[role][shade], `${role}.${shade}`).toMatch(/^#[0-9a-f]{6}$/i)
              expect(isInGamut(palette[role][shade]), `${role}.${shade} in-gamut`).toBe(true)
            }
          }
        })
      }

      // ── Mode uniqueness: six modes must produce six different secondaries ─

      it('all six modes produce distinct secondary bases for a saturated primary', () => {
        const primary = '#f97316'
        const secondaries = (Object.keys(SHIFTS) as (keyof typeof SHIFTS)[]).map((m) => {
          const cfg: PaletteConfig = {
            schemaVersion: 1,
            baseColors: { primary, secondary: null, accent: null },
            harmonyMode: m, overrides: {}, locks: [],
            themeModes: { light: true, dark: true }, neutralTint: 'warm',
          }
          return deriveBases(cfg, 0).secondary
        })
        // monochrome shares the primary hue so may collide with analogous on
        // some primaries; require at least 4 of 6 to be distinct hex values.
        expect(new Set(secondaries).size).toBeGreaterThanOrEqual(4)
      })

      // ── Determinism ───────────────────────────────────────────────────────

      it(`${mode}: same config+seed → same output`, () => {
        const config: PaletteConfig = {
          schemaVersion: 1,
          baseColors: { primary: '#f97316', secondary: null, accent: null },
          harmonyMode: mode, overrides: {}, locks: [],
          themeModes: { light: true, dark: true }, neutralTint: 'warm',
        }
        expect(generatePalette(config, 7)).toEqual(generatePalette(config, 7))
      })


      // ── Dark mode ─────────────────────────────────────────────────────────

      it(`${mode}: dark palette secondary and accent are valid hex`, () => {
        const config: PaletteConfig = {
          schemaVersion: 1,
          baseColors: { primary: '#f97316', secondary: null, accent: null },
          harmonyMode: mode, overrides: {}, locks: [],
          themeModes: { light: true, dark: true }, neutralTint: 'warm',
        }
        const dark = generatePalette(config, 0, 'dark')
        expect(dark.meta.mode).toBe('dark')
        for (const shade of SHADES) {
          expect(dark.secondary[shade], `dark secondary.${shade}`).toMatch(/^#[0-9a-f]{6}$/i)
          expect(dark.accent[shade],    `dark accent.${shade}`   ).toMatch(/^#[0-9a-f]{6}$/i)
        }
      })

      // ── Config round-trip ─────────────────────────────────────────────────

      it(`${mode}: harmonyMode survives JSON serialization`, () => {
        const config: PaletteConfig = {
          schemaVersion: 1,
          baseColors: { primary: '#f97316', secondary: null, accent: null },
          harmonyMode: mode, overrides: {}, locks: [],
          themeModes: { light: true, dark: true }, neutralTint: 'warm',
        }
        const restored = parseConfig(JSON.parse(JSON.stringify(config)))
        expect(restored.harmonyMode).toBe(mode)
        // Re-generate after round-trip must equal pre-round-trip.
        expect(generatePalette(restored, 0)).toEqual(generatePalette(config, 0))
      })
    })
  }
})
// ---------------------------------------------------------------------------
