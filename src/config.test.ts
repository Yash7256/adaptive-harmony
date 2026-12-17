import { describe, expect, it } from 'vitest'
import { parseConfig, validateConfig } from './config'
import { PaletteEngineError } from './failures'
import { resolveEngineVersion } from './palette'
import { generatePalette } from './palette'

const frontendConfig = {
  schemaVersion: 1,
  engineVersion: 2,
  baseColors: { primary: '#F97316', secondary: null, accent: null },
  harmonyMode: 'analogous',
  overrides: { 'semantic.success.base': '#16a34a' },
  locks: ['semantic', 'semantic.success'],
  themeModes: { light: true, dark: true },
  neutralTint: 'warm',
  extensions: { colorEngineVersion: 2 },
}

describe('shared config schema', () => {
  it('accepts frontend v2 configs and normalizes hex values', () => {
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

  it('continues to accept legacy role config during the compatibility window', () => {
    const legacyConfig = Object.fromEntries(
      Object.entries(frontendConfig).filter(([key]) => key !== 'engineVersion' && key !== 'extensions'),
    )
    expect(
      validateConfig({
        ...legacyConfig,
        overrides: { 'success.base': '#16a34a' },
        locks: ['success'],
      }).valid,
    ).toBe(true)
  })

  const { engineVersion: _topVersion, extensions: _extensions, ...legacyConfig } = frontendConfig
  it.each([
    [legacyConfig, 1],
    [{ ...legacyConfig, engineVersion: 1 }, 1],
    [{ ...legacyConfig, engineVersion: 2 }, 2],
    [{ ...legacyConfig, extensions: { colorEngineVersion: 1 } }, 1],
    [{ ...legacyConfig, extensions: { colorEngineVersion: 2 } }, 2],
  ] as const)('accepts version config and resolves expected version', (config, expected) => {
    const result = validateConfig(config)
    expect(result.valid, JSON.stringify(result)).toBe(true)
    if (result.valid) expect(resolveEngineVersion(result.config)).toBe(expected)
  })

  it.each([0, 3, '2', null])('rejects invalid extension engine version %s', (version) => {
    expect(validateConfig({ ...frontendConfig, engineVersion: undefined, extensions: { colorEngineVersion: version } }).valid).toBe(false)
  })

  it('accepts matching versions and rejects conflicts', () => {
    expect(validateConfig({ ...frontendConfig, engineVersion: 2, extensions: { colorEngineVersion: 2 } }).valid).toBe(true)
    expect(validateConfig({ ...frontendConfig, engineVersion: 1, extensions: { colorEngineVersion: 2 } }).valid).toBe(false)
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
  ] as const)('rejects malformed V2 theme override structure: %s', (_label, themeOverrides, code) => {
    const result = validateConfig({ ...frontendConfig, engineVersion: 2, extensions: { colorEngineVersion: 2, themeOverrides } })
    expect(result.valid).toBe(false)
    expect(() => parseConfig({ ...frontendConfig, engineVersion: 2, extensions: { colorEngineVersion: 2, themeOverrides } })).toThrow(PaletteEngineError)
    try {
      parseConfig({ ...frontendConfig, engineVersion: 2, extensions: { colorEngineVersion: 2, themeOverrides } })
    } catch (error) {
      expect(error).toMatchObject({ diagnostic: { code, engineVersion: 2 } })
    }
  })

  it('preserves V1 extension compatibility while enforcing strict V2 theme overrides', () => {
    const { engineVersion: _version, extensions: _extensions, ...legacyBase } = frontendConfig
    const legacy = { ...legacyBase, extensions: { themeOverrides: { sepia: null } } }
    expect(validateConfig(legacy).valid).toBe(true)
    expect(validateConfig({ ...legacy, engineVersion: 2, extensions: { colorEngineVersion: 2, themeOverrides: { sepia: null } } }).valid).toBe(false)
  })

  it('rejects invalid theme overrides when generation is called without parseConfig', () => {
    const invalid = {
      ...frontendConfig,
      extensions: { colorEngineVersion: 2, themeOverrides: { dark: { 'semantic.error.base': 'not-a-color' } } },
    }
    expect(() => generatePalette(invalid as never, 17, 'dark')).toThrow(PaletteEngineError)
    try {
      generatePalette(invalid as never, 17, 'dark')
    } catch (error) {
      expect(error).toMatchObject({ diagnostic: { code: 'PALETTE_INVALID_OVERRIDE', engineVersion: 2, tokenPath: 'dark.semantic.error.base' } })
    }
  })
})
