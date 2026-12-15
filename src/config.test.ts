import { describe, expect, it } from 'vitest'
import { parseConfig, validateConfig } from './config'
import { resolveEngineVersion } from './palette'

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
})
