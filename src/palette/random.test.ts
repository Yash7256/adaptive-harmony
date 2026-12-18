import { describe, expect, it } from 'vitest'
import { oklchInfo } from '../color/color-space'
import { generatePalette, generateRandomPaletteConfig } from '../index'

describe('generateRandomPaletteConfig', () => {
  it('is deterministic for the same seed', () => {
    const a = generateRandomPaletteConfig({ seed: 12345 })
    const b = generateRandomPaletteConfig({ seed: 12345 })
    expect(a.config).toEqual(b.config)
    expect(a.config.baseColors.primary).toBe(b.config.baseColors.primary)
  })

  it('produces varied configs across seeds', () => {
    const configs = Array.from({ length: 12 }, (_, i) => generateRandomPaletteConfig({ seed: 1000 + i }).config)
    const primaries = new Set(configs.map((c) => c.baseColors.primary))
    const harmonies = new Set(configs.map((c) => c.harmonyMode))
    expect(primaries.size).toBeGreaterThan(8)
    expect(harmonies.size).toBeGreaterThan(2)
  }, 15_000)

  it('returns valid configs compatible with generatePalette', () => {
    for (let i = 0; i < 12; i++) {
      const { config } = generateRandomPaletteConfig({ seed: 500 + i })
      const light = generatePalette(config, 0, 'light')
      const dark = generatePalette(config, 0, 'dark')
      expect(light.engineVersion).toBe(2)
      expect(dark.meta.mode).toBe('dark')
      expect(light.primary[500]).toMatch(/^#[0-9a-f]{6}$/i)
      expect(oklchInfo(light.primary[500]).l).toBeGreaterThan(0)
    }
  }, 15_000)

  it('avoids near-identical recent primaries when possible', () => {
    const first = generateRandomPaletteConfig({ seed: 77 }).config
    const second = generateRandomPaletteConfig({ seed: 77, history: [first] })
    expect(second.config.baseColors.primary).not.toBe(first.baseColors.primary)
  })

  it('covers all six harmony modes across a reasonable seed range', () => {
    // 60 seeds is enough to statistically hit all 6 modes (1/6 each, ~99.9% probability).
    const seen = new Set<string>()
    for (let i = 0; i < 60; i++) {
      seen.add(generateRandomPaletteConfig({ seed: 2000 + i }).config.harmonyMode)
    }
    const ALL_MODES = ['analogous', 'complementary', 'triadic', 'split-complementary', 'tetradic', 'monochrome']
    for (const mode of ALL_MODES) {
      expect(seen.has(mode), `random generation should eventually produce ${mode}`).toBe(true)
    }
  }, 60_000)

  it('tetradic random configs generate valid palettes', () => {
    // Scan up to 60 seeds; tetradic appears ~1-in-6 so expect at least one hit.
    const HEX_RE = /^#[0-9a-f]{6}$/i
    let found = 0
    for (let i = 0; i < 60 && found < 2; i++) {
      const result = generateRandomPaletteConfig({ seed: 3000 + i })
      if (result.config.harmonyMode !== 'tetradic') continue
      found++
      const palette = generatePalette(result.config, 0, 'light')
      expect(palette.engineVersion).toBe(2)
      for (const shade of [50, 500, 950] as const) {
        expect(palette.primary[shade]).toMatch(HEX_RE)
        expect(palette.secondary[shade]).toMatch(HEX_RE)
      }
    }
    expect(found, 'should find at least one tetradic config in 60 seeds').toBeGreaterThanOrEqual(1)
  }, 60_000)
})
