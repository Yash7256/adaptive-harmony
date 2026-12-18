import { oklchString, p3String } from '../color/color-space'
import type { GeneratedPalette } from '../core/types'
import { paletteTokens } from './tokens'

function block(selector: string, declarations: string[]): string[] {
  if (declarations.length === 0) return []
  return [`${selector} {`, ...declarations.map((line) => `  ${line}`), '}']
}

export function exportCss(palette: GeneratedPalette): string {
  const tokens = paletteTokens(palette)
  const fallback = tokens.map((token) => `${token.name}: ${token.value};`)
  const p3 = tokens
    .map((token) => {
      const value = palette.wideGamut?.[token.name] ?? p3String(token.value)
      return value ? `${token.name}: ${value};` : null
    })
    .filter((line): line is string => line !== null)
  const oklch = tokens.map((token) => `${token.name}: ${oklchString(token.value)};`)

  return [
    ...block(':root', fallback),
    '',
    ...block('@supports (color: color(display-p3 1 1 1))', ['  :root {', ...p3.map((line) => `  ${line}`), '  }']),
    '',
    ...block('@supports (color: oklch(0 0 0))', ['  :root {', ...oklch.map((line) => `  ${line}`), '  }']),
  ]
    .join('\n')
    .trim()
}
