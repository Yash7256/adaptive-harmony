import { describe, expect, it } from 'vitest'
import { deriveBases, generatePalette, HARMONY_SHIFTS, hexFromOklch, normalizeHue, oklchInfo, regenerateUnlocked, SHADES, SCALE_ROLES, type HarmonyMode, type PaletteConfig } from '../index'

const MODES = Object.keys(HARMONY_SHIFTS) as HarmonyMode[]
const CHROMATIC_PRIMARIES = [0, 1, 30, 179, 359].map((h) => hexFromOklch(0.62, 0.15, h))
const EDGE_PRIMARIES = [...CHROMATIC_PRIMARIES, '#808080', '#010101', '#000000', '#ffffff']

function config(primary: string, harmonyMode: HarmonyMode): PaletteConfig {
  return {
    schemaVersion: 1,
    baseColors: { primary, secondary: null, accent: null },
    harmonyMode,
    overrides: {},
    locks: [],
    themeModes: { light: true, dark: true },
    neutralTint: 'warm',
  }
}

function expectedShift(primary: string, offset: number, chromaScale: number, lightnessDelta: number): string {
  const info = oklchInfo(primary)
  return hexFromOklch(info.l + lightnessDelta, info.c * chromaScale, normalizeHue(info.h + offset))
}

describe('harmony mathematics', () => {
  it.each(MODES)('%s keeps its documented hue offsets for chromatic inputs', (mode) => {
    for (const primary of CHROMATIC_PRIMARIES) {
      const shifts = HARMONY_SHIFTS[mode]
      const monochrome = mode === 'monochrome'

      for (const seed of [0, 1, 7, -1, 10]) {
        const rotation = seed * 37
        const bases = deriveBases(config(primary, mode), seed)

        // Compare post-gamut HEX values to the exact seeded OKLCH transform.
        expect(bases.secondary).toBe(expectedShift(primary, shifts.secondary + rotation, monochrome ? 0.68 : 0.86, -0.03))
        expect(bases.accent).toBe(expectedShift(primary, shifts.accent - rotation, (monochrome ? 0.68 : 0.86) * 1.08, 0.02))
      }
    }
  })

  it('defines six distinct harmony configurations', () => {
    expect(new Set(MODES.map((mode) => JSON.stringify(HARMONY_SHIFTS[mode]))).size).toBe(6)
  })

  it.each(MODES)('%s is deterministic and returns valid role ramps for edge colors and themes', (mode) => {
    for (const primary of EDGE_PRIMARIES) {
      const paletteConfig = config(primary, mode)
      for (const theme of ['light', 'dark'] as const) {
        const first = generatePalette(paletteConfig, 19, theme)
        expect(generatePalette(paletteConfig, 19, theme)).toEqual(first)
        for (const role of SCALE_ROLES) {
          for (const shade of SHADES) {
            expect(first[role][shade], `${mode} ${primary} ${theme} ${role}.${shade}`).toMatch(/^#[0-9a-f]{6}$/i)
          }
        }
      }
    }
  })

  it.each(MODES)('%s keeps explicit overrides and locked role colors during regeneration', (mode) => {
    const paletteConfig = {
      ...config(CHROMATIC_PRIMARIES[0]!, mode),
      overrides: { 'secondary.500': '#123456' },
      locks: ['primary'],
    }
    const before = generatePalette(paletteConfig)
    const regenerated = regenerateUnlocked(paletteConfig, 7)
    const after = generatePalette(regenerated)

    expect(regenerated.harmonyMode).toBe(mode)
    expect(after.primary).toEqual(before.primary)
    expect(after.secondary[500]).toBe('#123456')
  })
})
