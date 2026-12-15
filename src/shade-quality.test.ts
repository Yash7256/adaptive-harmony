import { converter, parse } from 'culori'
import { describe, expect, it } from 'vitest'
import { deriveBasesV2, generatePalette, isInGamut, isInP3Gamut, oklchInfo, SCALE_ROLES, SHADES, type HarmonyMode, type PaletteConfig } from './index'

const MODES: readonly HarmonyMode[] = ['analogous', 'complementary', 'triadic', 'split-complementary', 'tetradic', 'monochrome']
const PRIMARIES = ['#f97316', '#2563eb', '#ffff00', '#ff00ff', '#000000', '#ffffff', '#808080'] as const
const toOklch = converter('oklch')

function config(primary: string, harmonyMode: HarmonyMode): PaletteConfig {
  return {
    schemaVersion: 1,
    engineVersion: 2,
    baseColors: { primary, secondary: null, accent: null },
    harmonyMode,
    overrides: {},
    locks: [],
    themeModes: { light: true, dark: true },
    neutralTint: 'warm',
  }
}

function hueDelta(a: number, b: number): number {
  const delta = Math.abs(a - b) % 360
  return delta > 180 ? 360 - delta : delta
}

describe('V2 shade quality', () => {
  it.each(MODES)('%s remains valid, monotonic, unique, and chroma-controlled for extreme inputs', (harmony) => {
    for (const primary of PRIMARIES) {
      const paletteConfig = config(primary, harmony)
      for (const seed of [0, 7]) {
        for (const mode of ['light', 'dark'] as const) {
          const palette = generatePalette(paletteConfig, seed, mode)
          for (const role of SCALE_ROLES) {
            const values = SHADES.map((shade) => palette[role][shade])
            expect(new Set(values).size, `${harmony} ${primary} seed ${seed} ${mode} ${role} shades`).toBe(SHADES.length)
            expect(values.every(isInGamut), `${harmony} ${primary} ${mode} ${role} gamut`).toBe(true)

            const infos = values.map(oklchInfo)
            expect(infos.every((color, index) => index === 0 || infos[index - 1]!.l > color.l), `${harmony} ${primary} ${mode} ${role} lightness`).toBe(true)
            const anchorIndex = values.indexOf(primary)
            const chromaDeltas = infos.slice(1).map((color, index) => ({
              shades: [SHADES[index], SHADES[index + 1]],
              delta: Math.abs(infos[index]!.c - color.c),
              anchorPair: index === anchorIndex || index + 1 === anchorIndex,
            }))
            expect(chromaDeltas.every(({ delta, anchorPair }) => anchorPair || delta <= 0.125), `${harmony} ${primary} seed ${seed} ${mode} ${role}: ${JSON.stringify(chromaDeltas)}`).toBe(true)
          }
        }
      }
    }
  }, 20000)

  it('keeps hue stable across chromatic shade scales', () => {
    for (const harmony of MODES) {
      const palette = generatePalette(config('#e11d48', harmony), 7, 'light')
      for (const role of SCALE_ROLES) {
        const referenceHue = oklchInfo(palette[role][500]).h
        for (const shade of SHADES) {
          const color = oklchInfo(palette[role][shade])
          if (color.c > 0.02) expect(hueDelta(referenceHue, color.h), `${harmony} ${role}.${shade}`).toBeLessThanOrEqual(8)
        }
      }
    }
  })

  it('preserves in-gamut P3 scales and their monotonic lightness independently of sRGB', () => {
    const palette = generatePalette(config('#ff00ff', 'triadic'), 7, 'light')
    for (const role of SCALE_ROLES) {
      const infos = SHADES.map((shade) => {
        const value = palette.wideGamut?.[`--${role}-${shade}`]
        expect(value).toMatch(/^color\(display-p3 /)
        expect(isInP3Gamut(value!)).toBe(true)
        const parsed = parse(value!)
        const converted = parsed && toOklch(parsed)
        expect(converted && Number.isFinite(converted.l)).toBe(true)
        return converted!.l!
      })
      expect(infos.every((value, index) => index === 0 || infos[index - 1]! > value), `${role} P3 lightness`).toBe(true)
    }
  })

  it.each(MODES)('%s keeps seeded variation and explicit secondary/accent bases', (harmony) => {
    const base = config('#f97316', harmony)
    const otherSeed = deriveBasesV2(base, 7)
    const defaultSeed = deriveBasesV2(base, 0)
    expect(otherSeed.secondary).not.toBe(defaultSeed.secondary)
    expect(otherSeed.accent).not.toBe(defaultSeed.accent)
    expect(generatePalette(base, 7)).not.toEqual(generatePalette(base, 0))

    const explicit: PaletteConfig = {
      ...base,
      baseColors: { primary: base.baseColors.primary, secondary: '#123456', accent: '#abcdef' },
    }
    expect(deriveBasesV2(explicit, 19)).toMatchObject({ secondary: '#123456', accent: '#abcdef' })
  })
})
