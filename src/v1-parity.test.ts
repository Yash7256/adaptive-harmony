import { describe, expect, it } from 'vitest'
import { generatePalette as generateLegacy } from './index'
import { hexFromOklch, normalizeColor } from './gamut'
import { generatePaletteV1 } from './v1'
import type { HarmonyMode, NeutralTint, PaletteConfig } from './types'

const colors: string[] = []
for (let hue = 0; hue < 360; hue += 10) {
  const color = hexFromOklch(0.62, 0.13, hue)
  if (!colors.includes(color)) colors.push(color)
}
for (const color of ['#ffff00', '#0000ff', '#000000', '#ffffff', '#808080', '#ff6a00', '#e11d48']) {
  const normalized = normalizeColor(color)
  if (normalized && !colors.includes(normalized)) colors.push(normalized)
}
const harmonies: HarmonyMode[] = ['analogous', 'complementary', 'triadic', 'split-complementary', 'tetradic', 'monochrome']
const tints: NeutralTint[] = ['warm', 'cool', 'neutral']

function legacyColors(config: PaletteConfig, seed: number) {
  const palette = generateLegacy(config, seed)
  return { primary: palette.primary, secondary: palette.secondary, accent: palette.accent, neutral: palette.neutral, semantic: palette.semantic }
}

describe('frozen v1 parity', () => {
  it('matches the original engine across colors, seeds, harmonies, and tints', () => {
    for (const color of colors) {
      for (const harmonyMode of harmonies) {
        for (const neutralTint of tints) {
          for (const seed of [0, 7]) {
            const config: PaletteConfig = {
              schemaVersion: 1,
              baseColors: { primary: color, secondary: null, accent: null },
              harmonyMode,
              overrides: {},
              locks: [],
              themeModes: { light: true, dark: true },
              neutralTint,
            }
            const palette = generatePaletteV1(config, seed)
            expect({ primary: palette.primary, secondary: palette.secondary, accent: palette.accent, neutral: palette.neutral, semantic: palette.semantic }).toEqual(
              legacyColors(config, seed),
            )
          }
        }
      }
    }
  })
})
