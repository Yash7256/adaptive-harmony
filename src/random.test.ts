import { describe, expect, it } from 'vitest'
import { generatePalette, generateRandomPaletteConfig } from './index'
import { oklchInfo } from './gamut'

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
  })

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
  })

  it('avoids near-identical recent primaries when possible', () => {
    const first = generateRandomPaletteConfig({ seed: 77 }).config
    const second = generateRandomPaletteConfig({ seed: 77, history: [first] })
    expect(second.config.baseColors.primary).not.toBe(first.baseColors.primary)
  })
})
