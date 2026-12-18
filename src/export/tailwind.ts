import { oklchString } from '../color/color-space'
import type { GeneratedPalette } from '../core/types'
import { paletteTokens } from './tokens'

export function exportTailwindV4(palette: GeneratedPalette): string {
  const tokens = paletteTokens(palette)
  const lines = tokens.map((token) => {
    const name = token.name.replace(/^--color-/, '').replace(/^--/, '')
    return `  --color-${name}: ${oklchString(token.value)};`
  })
  const p3Lines = tokens.flatMap((token) => {
    const value = palette.wideGamut?.[token.name]
    if (!value) return []
    const name = token.name.replace(/^--color-/, '').replace(/^--/, '')
    return [`  --color-${name}: ${value};`]
  })
  return [
    '@theme {', ...lines, '}',
    ...(p3Lines.length > 0 ? ['', '@supports (color: color(display-p3 1 1 1)) {', ':root {', ...p3Lines, '}', '}'] : []),
  ].join('\n')
}
