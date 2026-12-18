import type { GeneratedPalette } from '../core/types'
import { paletteTokens } from './tokens'

export interface FigmaVariable {
  name: string
  type: 'COLOR'
  values: { mode: string; value: string }
}

export interface FigmaVariableExport {
  mode: string
  variables: FigmaVariable[]
}

export function exportFigma(palette: GeneratedPalette): FigmaVariableExport {
  const mode = palette.meta.mode === 'dark' ? 'Dark' : 'Light'
  return {
    mode,
    variables: paletteTokens(palette).map((token) => ({
      name: token.name.replace(/^--/, ''),
      type: 'COLOR',
      values: { mode, value: token.value },
    })),
  }
}
