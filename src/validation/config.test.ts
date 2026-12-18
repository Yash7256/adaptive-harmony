import { describe, expect, it } from 'vitest'
import { generatePalette } from '../palette/generate'
import { parseConfig, validateConfig } from './config'
import { PaletteEngineError } from './failures'

const frontendConfig = {
  schemaVersion: 1,
  baseColors: { primary: '#F97316', secondary: null, accent: null },
  harmonyMode: 'analogous',
  overrides: { 'semantic.success.base': '#16a34a' },
  locks: ['semantic', 'semantic.success'],
  themeModes: { light: true, dark: true },
  neutralTint: 'warm',
}

describe('shared config schema', () => {
  it('accepts frontend configs and normalizes hex values', () => {
    const result = validateConfig(frontendConfig)
    expect(result.valid, JSON.stringify(result)).toBe(true)
    expect(parseConfig(frontendConfig).baseColors.primary).toBe('#f97316')
  })

  it('accepts all six harmony modes', () => {
    const modes = ['analogous', 'complementary', 'triadic', 'split-complementary', 'tetradic', 'monochrome'] as const
    for (const harmonyMode of modes) {
      const result = validateConfig({ ...frontendConfig, harmonyMode })
      expect(result.valid, `expected ${harmonyMode} to be valid`).toBe(true)
    }
  })

  it('rejects an unknown harmony mode', () => {
    const result = validateConfig({ ...frontendConfig, harmonyMode: 'rainbow' })
    expect(result.valid).toBe(false)
    if (!result.valid) expect(result.errors.join(' ')).toContain('harmonyMode')
  })

  it('rejects unsupported legacy role overrides and locks', () => {
    expect(validateConfig({ ...frontendConfig, overrides: { 'success.base': '#16a34a' } }).valid).toBe(false)
    expect(validateConfig({ ...frontendConfig, locks: ['success'] }).valid).toBe(false)
    // background/surface base overrides are engine-supported tokens.
    expect(
      validateConfig({ ...frontendConfig, overrides: { 'background.base': '#ffffff', 'surface.base': '#f5f5f5' } }).valid,
    ).toBe(true)
  })

  it.each([1, 2, 3, '2', null])('rejects a top-level engineVersion field: %s', (version) => {
    expect(validateConfig({ ...frontendConfig, engineVersion: version }).valid).toBe(false)
  })

  it('treats extension payloads as opaque client data', () => {
    const result = validateConfig({ ...frontendConfig, extensions: { projectTag: 'frontend', nested: { flags: [1, 2] } } })
    expect(result.valid).toBe(true)
    if (result.valid) expect(result.config.extensions).toMatchObject({ projectTag: 'frontend' })
  })

  it.each([
    ['unknown theme', { sepia: { 'primary.500': '#123456' } }, 'PALETTE_UNSUPPORTED_CONFIGURATION'],
    ['array theme map', { light: [{ 'primary.500': '#123456' }] }, 'PALETTE_UNSUPPORTED_CONFIGURATION'],
    ['null theme map', { dark: null }, 'PALETTE_UNSUPPORTED_CONFIGURATION'],
    ['primitive theme map', { light: 3 }, 'PALETTE_UNSUPPORTED_CONFIGURATION'],
    ['invalid light color', { light: { 'primary.500': 'orange' } }, 'PALETTE_INVALID_OVERRIDE'],
    ['invalid dark color', { dark: { 'accent.900': '#12' } }, 'PALETTE_INVALID_OVERRIDE'],
    ['unsupported role', { light: { 'brand.500': '#123456' } }, 'PALETTE_INVALID_OVERRIDE'],
    ['unsupported shade', { light: { 'primary.1000': '#123456' } }, 'PALETTE_INVALID_OVERRIDE'],
    ['unsupported semantic token', { light: { 'semantic.success.500': '#123456' } }, 'PALETTE_INVALID_OVERRIDE'],
    ['malformed top-level value', [], 'PALETTE_UNSUPPORTED_CONFIGURATION'],
  ] as const)('rejects malformed theme override structure: %s', (_label, themeOverrides, code) => {
    const result = validateConfig({ ...frontendConfig, extensions: { themeOverrides } })
    expect(result.valid).toBe(false)
    expect(() => parseConfig({ ...frontendConfig, extensions: { themeOverrides } })).toThrow(PaletteEngineError)
    try {
      parseConfig({ ...frontendConfig, extensions: { themeOverrides } })
    } catch (error) {
      expect(error).toMatchObject({ diagnostic: { code, engineVersion: 2 } })
    }
  })

  it('always enforces strict theme overrides', () => {
    expect(validateConfig({ ...frontendConfig, extensions: { themeOverrides: { sepia: null } } }).valid).toBe(false)
  })

  it('rejects invalid theme overrides when generation is called without parseConfig', () => {
    const invalid = {
      ...frontendConfig,
      extensions: { themeOverrides: { dark: { 'semantic.error.base': 'not-a-color' } } },
    }
    expect(() => generatePalette(invalid as never, 17, 'dark')).toThrow(PaletteEngineError)
    try {
      generatePalette(invalid as never, 17, 'dark')
    } catch (error) {
      expect(error).toMatchObject({ diagnostic: { code: 'PALETTE_INVALID_OVERRIDE', engineVersion: 2, tokenPath: 'dark.semantic.error.base' } })
    }
  })
})
