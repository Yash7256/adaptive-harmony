import { oklchString } from '../color/color-space'
import type { GeneratedPalette } from '../core/types'
import { paletteTokens } from './tokens'

export interface DtcgDocument {
  $description: string
  [group: string]: unknown
}

export function exportDtcg(palette: GeneratedPalette): DtcgDocument {
  const tokenDocument: DtcgDocument = {
    $description: `Adaptive Harmony palette · engine v${palette.engineVersion} · ${palette.meta.mode}`,
  }

  for (const token of paletteTokens(palette)) {
    const path = token.name.replace(/^--/, '').split('-')
    let group = tokenDocument as Record<string, unknown>
    for (const segment of path.slice(0, -1)) {
      const existing = group[segment]
      if (!existing || typeof existing !== 'object') group[segment] = {}
      group = group[segment] as Record<string, unknown>
    }
    group[path[path.length - 1]] = {
      $type: 'color',
      $value: token.value,
      $extensions: { 'com.craftroom.oklch': oklchString(token.value) },
    }
  }

  return tokenDocument
}
