import { describe, expect, it } from 'vitest'
import { contrastCheck, contrastValue, diagnoseContrastPairs, relativeLuminance, wcagRatio } from '../index'

describe('contrast calculations reject unverified input', () => {
  it('calculates WCAG relative luminance and ratios for black, white, and identical colors', () => {
    expect(relativeLuminance('#000000')).toBe(0)
    expect(relativeLuminance('#ffffff')).toBeCloseTo(1, 12)
    expect(wcagRatio('#000000', '#ffffff')).toBeCloseTo(21, 10)
    expect(wcagRatio('#777777', '#777777')).toBe(1)
    expect(contrastValue('#ffffff', '#000000')).toBeCloseTo(21, 10)
    expect(contrastCheck('same', '#abcdef', '#abcdef')).toMatchObject({ ratio: 1, passesAA: false })
  })

  it.each([
    () => relativeLuminance('not-a-color'),
    () => wcagRatio('not-a-color', '#ffffff'),
    () => wcagRatio('#000000', 'invalid'),
    () => contrastValue('#ffffff', 'invalid'),
    () => contrastCheck('invalid', 'invalid', '#ffffff'),
  ])('throws for invalid colors instead of scoring a fallback color', (calculate) => {
    expect(calculate).toThrow(TypeError)
  })

  it('returns a structured invalid diagnostic for an invalid accessibility pair', () => {
    const [result] = diagnoseContrastPairs([{
      id: 'invalid-pair',
      theme: 'light',
      foregroundToken: 'text.body',
      foreground: 'not-a-color',
      backgroundToken: 'tokens.background',
      background: '#ffffff',
      requirement: 'aa-normal-text',
    }])
    expect(result).toMatchObject({
      status: 'invalid',
      verificationState: 'not-evaluated',
      value: null,
      threshold: 4.5,
    })
  })
})
