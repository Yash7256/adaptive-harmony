import { describe, expect, it } from 'vitest'
import { convertColorSpace, deltaEOkLab, isInGamut, isInP3Gamut } from './gamut'

describe('explicit sRGB and Display P3 conversion', () => {
  it('converts sRGB to P3 and back within a small numeric tolerance', () => {
    const p3 = convertColorSpace('#e74c3c', 'srgb', 'display-p3')
    expect(p3).toMatch(/^color\(display-p3 /)
    const srgb = convertColorSpace(p3!, 'display-p3', 'srgb')
    expect(srgb).toMatch(/^#[0-9a-f]{6}$/i)
    expect(deltaEOkLab('#e74c3c', srgb!)).toBeLessThan(0.004)
  })

  it('preserves P3-only colors until deterministic sRGB gamut mapping is requested', () => {
    const p3OnlyRed = 'color(display-p3 1 0 0)'
    expect(isInP3Gamut(p3OnlyRed)).toBe(true)
    expect(isInGamut(p3OnlyRed)).toBe(false)
    const fallback = convertColorSpace(p3OnlyRed, 'display-p3', 'srgb')
    expect(fallback).toMatch(/^#[0-9a-f]{6}$/i)
    expect(isInGamut(fallback!)).toBe(true)
    expect(convertColorSpace(p3OnlyRed, 'display-p3', 'display-p3')).toMatch(/^color\(display-p3 /)
  })

  it('rejects invalid input and incorrectly declared source spaces', () => {
    expect(convertColorSpace('not-a-color', 'srgb', 'display-p3')).toBeNull()
    expect(convertColorSpace('color(display-p3 1 0 0)', 'srgb', 'display-p3')).toBeNull()
    expect(convertColorSpace('#ff0000', 'display-p3', 'srgb')).toBeNull()
    expect(convertColorSpace('#111111', 'srgb', 'display-p3')).toMatch(/^color\(display-p3 /)
  })
})
