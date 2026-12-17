import { describe, expect, it } from 'vitest'
import { configFailureDiagnostic, PaletteEngineError, parseConfig, toPaletteFailureDiagnostic } from './index'

describe('stable generation failure diagnostics', () => {
  it('classifies malformed config fields and invalid overrides with stable identifiers', () => {
    expect(configFailureDiagnostic(['baseColors.primary must be a hex color'])).toMatchObject({
      code: 'PALETTE_INVALID_INPUT',
      category: 'invalid-input',
      field: 'baseColors.primary',
      stage: 'input-validation',
      recoverable: true,
    })
    expect(configFailureDiagnostic(['invalid override key: primary.1000'])).toMatchObject({
      code: 'PALETTE_INVALID_OVERRIDE',
      category: 'override-failure',
      tokenPath: 'primary.1000',
      suggestedAction: expect.stringContaining('primary.1000'),
    })
    expect(configFailureDiagnostic(['engineVersion must be 1 or 2'])).toMatchObject({
      code: 'PALETTE_UNSUPPORTED_ENGINE_VERSION',
      category: 'version-failure',
    })
    expect(configFailureDiagnostic(['harmonyMode must be a supported harmony mode'])).toMatchObject({
      code: 'PALETTE_UNSUPPORTED_CONFIGURATION',
      category: 'unsupported-configuration',
    })
  })

  it('keeps parseConfig messages compatible while exposing structured diagnostics', () => {
    try {
      parseConfig({
        schemaVersion: 1,
        baseColors: { primary: 'not-color', secondary: null, accent: null },
        harmonyMode: 'analogous',
        overrides: {},
        locks: [],
        themeModes: { light: true, dark: true },
        neutralTint: 'warm',
      })
      throw new Error('Expected invalid config to fail')
    } catch (error) {
      expect(error).toBeInstanceOf(PaletteEngineError)
      expect(error).toMatchObject({
        message: 'The palette configuration is invalid.',
        diagnostic: { code: 'PALETTE_INVALID_INPUT', stage: 'input-validation' },
      })
    }
  })

  it('maps internal exceptions to safe public diagnostics without stack or cause fields', () => {
    const internal = new Error('DB_PASSWORD=private; /srv/secret.ts:42')
    const diagnostic = toPaletteFailureDiagnostic(internal, { stage: 'candidate-generation', engineVersion: 2 })
    expect(diagnostic).toMatchObject({
      code: 'PALETTE_UNEXPECTED_FAILURE',
      category: 'generation-failure',
      stage: 'candidate-generation',
      engineVersion: 2,
      recoverable: true,
    })
    expect(JSON.stringify(diagnostic)).not.toContain('DB_PASSWORD')
    expect(JSON.stringify(diagnostic)).not.toContain('/srv/secret.ts')
    expect(diagnostic).not.toHaveProperty('stack')
    expect(diagnostic).not.toHaveProperty('cause')
  })
})
