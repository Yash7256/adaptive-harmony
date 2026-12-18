import { describe, expect, it } from 'vitest'
import { convertColorSpace, deltaEOkLab } from './color-space'
import { isInGamut, isInP3Gamut } from './gamut'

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

  it('keeps independent gamut bounds for sRGB, P3, and out-of-gamut input', () => {
    const sRgbBoundary = '#ff0000'
    const p3Boundary = 'color(display-p3 1 0 0)'
    expect(isInGamut(sRgbBoundary)).toBe(true)
    expect(isInP3Gamut(sRgbBoundary)).toBe(true)
    expect(isInP3Gamut(p3Boundary)).toBe(true)
    expect(isInGamut(p3Boundary)).toBe(false)

    const fitted = convertColorSpace('color(display-p3 1.2 -0.1 0.3)', 'display-p3', 'display-p3')
    expect(fitted).toMatch(/^color\(display-p3 /)
    expect(isInP3Gamut(fitted!)).toBe(true)
    expect(convertColorSpace('color(display-p3 1.2 -0.1 0.3)', 'display-p3', 'srgb')).toMatch(/^#[0-9a-f]{6}$/i)
    expect(isInGamut(convertColorSpace('color(display-p3 1.2 -0.1 0.3)', 'display-p3', 'srgb')!)).toBe(true)
  })

  it('rejects invalid input and incorrectly declared source spaces', () => {
    expect(convertColorSpace('not-a-color', 'srgb', 'display-p3')).toBeNull()
    expect(convertColorSpace('color(display-p3 1 0 0)', 'srgb', 'display-p3')).toBeNull()
    expect(convertColorSpace('#ff0000', 'display-p3', 'srgb')).toBeNull()
    expect(convertColorSpace('#111111', 'srgb', 'display-p3')).toMatch(/^color\(display-p3 /)
  })
})
