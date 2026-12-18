import type { GeneratedPalette } from '../core/types'
import { SCALE_ROLES, SEMANTIC_NAMES, SHADES } from '../core/types'

export interface ColorToken {
  name: string
  value: string
}

export function paletteTokens(palette: GeneratedPalette): ColorToken[] {
  const tokens: ColorToken[] = []

  for (const role of SCALE_ROLES) {
    for (const shade of SHADES) {
      tokens.push({ name: `--${role}-${shade}`, value: palette[role][shade] })
      tokens.push({ name: `--text-on-${role}-${shade}`, value: palette.textOn[role][shade] })
    }
  }

  for (const name of SEMANTIC_NAMES) {
    tokens.push({ name: `--semantic-${name}`, value: palette.semantic[name] })
  }

  tokens.push({ name: '--background', value: palette.meta.background })
  tokens.push({ name: '--surface', value: palette.meta.surface })

  return tokens
}
