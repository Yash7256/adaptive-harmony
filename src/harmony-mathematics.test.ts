import { describe, expect, it } from 'vitest'
import { clampChroma, converter, formatHex, type Oklch } from 'culori'
import { deriveBasesV1, deriveBasesV2, generatePalette, HARMONY_SHIFTS, hexFromOklch, normalizeHue, oklchInfo, regenerateUnlocked, SHADES, SCALE_ROLES, type HarmonyMode, type PaletteConfig } from './index'

const MODES = Object.keys(HARMONY_SHIFTS) as HarmonyMode[]
const CHROMATIC_PRIMARIES = [0, 1, 30, 179, 359].map((h) => hexFromOklch(0.62, 0.15, h))
const EDGE_PRIMARIES = [...CHROMATIC_PRIMARIES, '#808080', '#010101', '#000000', '#ffffff']

function config(primary: string, harmonyMode: HarmonyMode, engineVersion: 1 | 2 = 2): PaletteConfig {
  return {
    schemaVersion: 1,
    engineVersion,
    baseColors: { primary, secondary: null, accent: null },
    harmonyMode,
    overrides: {},
    locks: [],
    themeModes: { light: true, dark: true },
    neutralTint: 'warm',
  }
}

const toOklch = converter('oklch')

function expectedShiftV1(primary: string, offset: number, chromaScale: number, lightnessDelta: number): string {
  const info = toOklch(primary) as Oklch
  return formatHex(clampChroma({ mode: 'oklch', l: Math.min(1, Math.max(0, (info.l ?? 0.6) + lightnessDelta)), c: Math.max(0, (info.c ?? 0.12) * chromaScale), h: normalizeHue((info.h ?? 0) + offset) }, 'rgb'))
}

function expectedShift(primary: string, offset: number, chromaScale: number, lightnessDelta: number): string {
  const info = oklchInfo(primary)
  return hexFromOklch(info.l + lightnessDelta, info.c * chromaScale, normalizeHue(info.h + offset))
}

describe('harmony mathematics', () => {
  it.each(MODES)('%s keeps its documented V1 and V2 hue offsets for chromatic inputs', (mode) => {
    for (const primary of CHROMATIC_PRIMARIES) {
      const shifts = HARMONY_SHIFTS[mode]
      const monochrome = mode === 'monochrome'

      for (const seed of [0, 1, 7, -1, 10]) {
        const rotation = seed * 37
        const v1 = deriveBasesV1(config(primary, mode, 1), seed)
        const v2 = deriveBasesV2(config(primary, mode, 2), seed)
        const v1Primary = seed === 0 ? primary : expectedShiftV1(primary, rotation, 1, 0)

        // Compare post-gamut HEX values to the exact seeded OKLCH transform,
        // accounting for each version's conversion and gamut-mapping path.
        expect(v1.primary).toBe(v1Primary)
        expect(v1.secondary).toBe(expectedShiftV1(v1Primary, shifts.secondary + rotation, monochrome ? 0.55 : 0.82, -0.04))
        expect(v1.accent).toBe(expectedShiftV1(v1Primary, shifts.accent - rotation, monochrome ? 0.72 : 0.95, 0.03))
        expect(v2.secondary).toBe(expectedShift(primary, shifts.secondary + rotation, monochrome ? 0.68 : 0.86, -0.03))
        expect(v2.accent).toBe(expectedShift(primary, shifts.accent - rotation, (monochrome ? 0.68 : 0.86) * 1.08, 0.02))
      }
    }
  })

  it('defines six distinct harmony configurations', () => {
    expect(new Set(MODES.map((mode) => JSON.stringify(HARMONY_SHIFTS[mode]))).size).toBe(6)
  })

  it.each(MODES)('%s is deterministic and returns valid role ramps for edge colors and themes', (mode) => {
    for (const primary of EDGE_PRIMARIES) {
      for (const engineVersion of [1, 2] as const) {
        const paletteConfig = config(primary, mode, engineVersion)
        for (const theme of ['light', 'dark'] as const) {
          const first = generatePalette(paletteConfig, 19, theme)
          expect(generatePalette(paletteConfig, 19, theme)).toEqual(first)
          for (const role of SCALE_ROLES) {
            for (const shade of SHADES) {
              expect(first[role][shade], `${mode} ${engineVersion} ${primary} ${theme} ${role}.${shade}`).toMatch(/^#[0-9a-f]{6}$/i)
            }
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
