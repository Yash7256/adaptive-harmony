import { describe, expect, it } from 'vitest'
import {
  exportCss,
  exportDtcg,
  exportFigma,
  exportPalette,
  exportTailwindV4,
  generatePalette,
  PaletteEngineError,
  type PaletteConfig,
} from './index'

const config: PaletteConfig = {
  schemaVersion: 1,
  engineVersion: 2,
  baseColors: { primary: '#ff6a00', secondary: null, accent: null },
  harmonyMode: 'analogous',
  overrides: {},
  locks: [],
  themeModes: { light: true, dark: true },
  neutralTint: 'warm',
}

describe('engine exports', () => {
  it('maps unexpected serialization failures to a safe export diagnostic', () => {
    expect(() => exportPalette(null as never, 'css')).toThrow(PaletteEngineError)
    try {
      exportPalette(null as never, 'css')
    } catch (error) {
      expect(error).toMatchObject({ diagnostic: {
        code: 'PALETTE_UNEXPECTED_FAILURE', category: 'export-failure', stage: 'export', engineVersion: 2,
      } })
      expect(JSON.stringify((error as PaletteEngineError).diagnostic)).not.toContain('TypeError')
    }
  })

  it('writes CSS variables with hex fallback and layered @supports values', () => {
    const palette = generatePalette(config)
    const css = exportCss(palette)
    expect(css).toContain('--primary-600: #')
    expect(css).toContain('@supports (color: color(display-p3 1 1 1))')
    expect(palette.wideGamut?.['--primary-50']).toMatch(/^color\(display-p3 /)
    expect(css).toContain(`--primary-50: ${palette.wideGamut?.['--primary-50']}`)
    expect(css).toContain('@supports (color: oklch(0 0 0))')
    expect(css).toContain('--primary-600: oklch(')
    expect(palette.wideGamut?.['--semantic-success']).toMatch(/^color\(display-p3 /)
    expect(palette.wideGamut?.['--background']).toMatch(/^color\(display-p3 /)
    expect(palette.wideGamut?.['--surface']).toMatch(/^color\(display-p3 /)
    expect(css).toContain(`--semantic-success: ${palette.wideGamut?.['--semantic-success']}`)
  })

  it('writes Tailwind v4 theme variables', () => {
    const theme = exportTailwindV4(generatePalette(config))
    expect(theme).toContain('@theme {')
    expect(theme).toContain('--color-primary-600: oklch(')
    expect(theme).toContain('@supports (color: color(display-p3 1 1 1))')
    expect(theme).toMatch(/--color-primary-600: color\(display-p3 /)
  })

  it('writes DTCG JSON tokens', () => {
    const tokenDocument = exportDtcg(generatePalette(config)) as unknown as Record<string, Record<string, unknown>>
    expect(tokenDocument.$description).toContain('engine v2')
    expect(tokenDocument.primary['600']).toMatchObject({ $type: 'color' })
  })

  it('writes Figma variables and dispatches formats', () => {
    const palette = generatePalette(config)
    const variables = exportFigma(palette)
    expect(variables.mode).toBe('Light')
    expect(variables.variables.some((variable) => variable.name === 'primary-600')).toBe(true)
    expect(exportPalette(palette, 'figma')).toContain('"variables"')
  })

  it('serializes explicit HEX shade overrides as actual Display P3 values', () => {
    const palette = generatePalette({ ...config, overrides: { 'primary.700': '#123456' } })
    expect(palette.primary[700]).toBe('#123456')
    expect(palette.wideGamut?.['--primary-700']).toMatch(/^color\(display-p3 /)
    expect(palette.wideGamut?.['--text-on-primary-700']).toMatch(/^color\(display-p3 /)
    expect(exportCss(palette)).toContain(`--primary-700: ${palette.wideGamut?.['--primary-700']}`)
  })
})
