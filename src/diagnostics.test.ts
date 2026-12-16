import { describe, expect, it } from 'vitest'
import { generatePalette } from './index'
import { isInGamut } from './gamut'
import {
  diagnoseColorVisionPairs,
  diagnoseContrastPairs,
  diagnoseSemanticDistinction,
  simulateColorVision,
} from './diagnostics'

describe('shared palette diagnostics', () => {
  it('evaluates explicit AA, AAA, large-text and non-text contrast requirements', () => {
    const results = diagnoseContrastPairs([
      { id: 'body', theme: 'light', foregroundToken: 'text.body', foreground: '#777777', backgroundToken: 'tokens.background', background: '#ffffff', requirement: 'aa-normal-text' },
      { id: 'large', theme: 'light', foregroundToken: 'text.large', foreground: '#777777', backgroundToken: 'tokens.background', background: '#ffffff', requirement: 'aa-large-text' },
      { id: 'non-text', theme: 'light', foregroundToken: 'focus.ring', foreground: '#777777', backgroundToken: 'tokens.surface', background: '#ffffff', requirement: 'non-text' },
      { id: 'aaa', theme: 'light', foregroundToken: 'text.body', foreground: '#777777', backgroundToken: 'tokens.background', background: '#ffffff', requirement: 'aaa-normal-text' },
      { id: 'reverse', theme: 'dark', foregroundToken: 'text.body', foreground: '#ffffff', backgroundToken: 'tokens.background', background: '#000000', requirement: 'aa-normal-text' },
    ])

    expect(results.map((result) => result.status)).toEqual(['fail', 'pass', 'pass', 'fail', 'pass'])
    expect(results[0].value).toBeCloseTo(4.4781, 3)
    expect(results[0]).toMatchObject({ threshold: 4.5, theme: 'light', foregroundToken: 'text.body' })
    expect(results[3].threshold).toBe(7)
    expect(results[4].value).toBe(21)

    const boundaries = diagnoseContrastPairs([
      { id: 'aa-pass', theme: 'light', foregroundToken: 'text', foreground: '#767676', backgroundToken: 'background', background: '#ffffff', requirement: 'aa-normal-text' },
      { id: 'large-pass', theme: 'light', foregroundToken: 'text', foreground: '#949494', backgroundToken: 'background', background: '#ffffff', requirement: 'aa-large-text' },
      { id: 'large-fail', theme: 'light', foregroundToken: 'text', foreground: '#959595', backgroundToken: 'background', background: '#ffffff', requirement: 'aa-large-text' },
      { id: 'aaa-pass', theme: 'light', foregroundToken: 'text', foreground: '#595959', backgroundToken: 'background', background: '#ffffff', requirement: 'aaa-normal-text' },
      { id: 'aaa-fail', theme: 'light', foregroundToken: 'text', foreground: '#5a5a5a', backgroundToken: 'background', background: '#ffffff', requirement: 'aaa-normal-text' },
    ])
    expect(boundaries.map(({ status }) => status)).toEqual(['pass', 'pass', 'fail', 'pass', 'fail'])
  })

  it('reports missing and malformed colors as invalid without mutating inputs', () => {
    const pairs = [
      { id: 'missing', theme: 'dark' as const, foregroundToken: 'text.body', foreground: undefined, backgroundToken: 'tokens.background', background: '#000000', requirement: 'aa-normal-text' as const },
      { id: 'bad', theme: 'light' as const, foregroundToken: 'text.body', foreground: 'not-a-color', backgroundToken: 'tokens.background', background: '#ffffff', requirement: 'aa-normal-text' as const },
    ]
    const before = structuredClone(pairs)
    expect(diagnoseContrastPairs(pairs).map(({ status }) => status)).toEqual(['invalid', 'invalid'])
    expect(pairs).toEqual(before)
  })

  it('measures disabled controls without presenting a WCAG pass requirement', () => {
    const [result] = diagnoseContrastPairs([
      { id: 'disabled', theme: 'dark', foregroundToken: null, foregroundLiteral: 'Literal #777777', foreground: '#777777', backgroundToken: 'tokens.surface', background: '#ffffff', requirement: 'inactive-component' },
    ])
    expect(result).toMatchObject({ status: 'not-applicable', threshold: null, value: expect.any(Number), foregroundToken: null, foregroundLiteral: 'Literal #777777' })
  })

  it('marks Display P3 contrast values as sRGB approximations for in-gamut and out-of-sRGB colors', () => {
    const srgb = diagnoseContrastPairs([
      { id: 'srgb', theme: 'light', foregroundToken: 'text', foreground: '#777777', backgroundToken: 'background', background: '#ffffff', requirement: 'aa-normal-text' },
    ])[0]!
    expect(srgb.status).toBe('fail')
    expect(srgb.explanation).not.toContain('approximated in sRGB')
    expect(srgb.value).toBeCloseTo(4.4781, 3)

    const p3Values = ['color(display-p3 0.5 0.5 0.5)', 'color(display-p3 1 0 0)']
    expect(isInGamut(p3Values[0]!)).toBe(true)
    expect(isInGamut(p3Values[1]!)).toBe(false)
    for (const foreground of p3Values) {
      const [diagnostic] = diagnoseContrastPairs([
        { id: 'p3', theme: 'light', foregroundToken: 'p3.foreground', foreground, backgroundToken: 'background', background: '#ffffff', requirement: 'aa-normal-text' },
      ])
      expect(diagnostic.foreground).toBe(foreground)
      expect(diagnostic.explanation).toContain('approximated in sRGB')
      expect(diagnostic.explanation).toContain('not an exact P3 contrast result')
    }
  })

  it('compares every semantic pair and reports missing values explicitly', () => {
    const distinct = { success: '#008000', warning: '#ffcc00', error: '#cc0000', info: '#0066cc' }
    expect(diagnoseSemanticDistinction(distinct)).toHaveLength(6)
    expect(diagnoseSemanticDistinction(distinct).every((result) => Number.isFinite(result.deltaE))).toBe(true)
    expect(diagnoseSemanticDistinction({ ...distinct, warning: undefined }).filter(({ status }) => status === 'invalid')).toHaveLength(3)
    const close = diagnoseSemanticDistinction({ success: '#808080', warning: '#858585', error: '#8c8c8c', info: '#989898' })
    expect(close.find(({ first, second }) => first === 'success' && second === 'warning')?.status).toBe('fail')
    expect(close.find(({ first, second }) => first === 'success' && second === 'info')?.status).toBe('warning')
    expect(distinct).toEqual({ success: '#008000', warning: '#ffcc00', error: '#cc0000', info: '#0066cc' })
  })

  it('keeps semantic distinction separate from light/dark foreground contrast', () => {
    const colors = { success: '#008000', warning: '#ffcc00', error: '#777777', info: '#0066cc' }
    const lightSemantics = diagnoseSemanticDistinction(colors, 'light')
    const darkSemantics = diagnoseSemanticDistinction(colors, 'dark')
    expect(lightSemantics.every(({ theme }) => theme === 'light')).toBe(true)
    expect(darkSemantics.every(({ theme }) => theme === 'dark')).toBe(true)
    const [contrast] = diagnoseContrastPairs([
      { id: 'error-on-light', theme: 'light', foregroundToken: 'semantic.error', foreground: colors.error, backgroundToken: 'tokens.surface', background: '#ffffff', requirement: 'aa-normal-text' },
      { id: 'error-on-dark', theme: 'dark', foregroundToken: 'semantic.error', foreground: colors.error, backgroundToken: 'tokens.surface', background: '#111111', requirement: 'aa-normal-text' },
    ])
    expect(lightSemantics.find(({ first, second }) => first === 'success' && second === 'error')?.status).toBe('pass')
    expect(contrast.status).toBe('fail')
  })

  it('is deterministic across all generated harmony modes, themes, and representative seeds', () => {
    const harmonyModes = ['analogous', 'complementary', 'triadic', 'split-complementary', 'tetradic', 'monochrome'] as const
    for (const harmonyMode of harmonyModes) {
      for (const seed of [0, 7]) {
        for (const theme of ['light', 'dark'] as const) {
          const config = {
            schemaVersion: 1 as const,
            engineVersion: 2 as const,
            baseColors: { primary: '#e74c3c', secondary: null, accent: null },
            harmonyMode,
            overrides: {},
            locks: [],
            themeModes: { light: true, dark: true },
            neutralTint: 'warm' as const,
          }
          const first = generatePalette(config, seed, theme)
          const second = generatePalette(config, seed, theme)
          const firstDiagnostics = diagnoseSemanticDistinction(first.semantic, theme)
          const secondDiagnostics = diagnoseSemanticDistinction(second.semantic, theme)
          expect(firstDiagnostics, `${harmonyMode} seed=${seed} ${theme}`).toEqual(secondDiagnostics)
          expect(firstDiagnostics).toHaveLength(6)
          expect(firstDiagnostics.every(({ deltaE, theme: resultTheme }) => Number.isFinite(deltaE) && resultTheme === theme)).toBe(true)
          expect(firstDiagnostics.every(({ explanation }) => !/WCAG|conformance/i.test(explanation))).toBe(true)
        }
      }
    }
  })

  it('uses deterministic Machado severity 1.0 simulations for all three deficiencies', () => {
    const source = '#e74c3c'
    const values = (['protanopia', 'deuteranopia', 'tritanopia'] as const).map((type) => simulateColorVision(source, type))
    expect(values).toEqual(['#786d39', '#9f8f36', '#fe1b49'])
    expect(new Set(values).size).toBe(3)
    expect(source).toBe('#e74c3c')
    for (const deficiency of ['protanopia', 'deuteranopia', 'tritanopia'] as const) {
      const input = [
        { theme: 'light', firstToken: 'semantic.success', firstColor: '#008000', secondToken: 'semantic.error', secondColor: '#cc0000' },
      ] as const
      const before = structuredClone(input)
      const [result] = diagnoseColorVisionPairs(input, deficiency)
      expect(result.deficiency).toBe(deficiency)
      expect(result.theme).toBe('light')
      expect(result.deltaE).toBeGreaterThanOrEqual(0)
      expect(input).toEqual(before)
    }
    expect(simulateColorVision('color(display-p3 1 0 0)', 'tritanopia')).toMatch(/^#[0-9a-f]{6}$/i)
    expect(diagnoseColorVisionPairs([
      { theme: 'dark', firstToken: 'a', firstColor: 'invalid', secondToken: 'b', secondColor: '#ffffff' },
    ], 'tritanopia')[0].status).toBe('invalid')
  })
})
