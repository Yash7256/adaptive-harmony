import { converter, formatHex, type Color } from 'culori'
import { hexFromOklch, normalizeColor, parseColor, safeColor } from './color-space'
import { clamp, normalizeHue } from './math'
import type { ColorFormat, HsvValues } from '../core/types'

const toHsl = converter('hsl')
const toHsv = converter('hsv')
const toOklch = converter('oklch')
const toRgb = converter('rgb')

function round(value: number, decimals = 0): number {
  const factor = 10 ** decimals
  return Math.round(value * factor) / factor
}

export function formatColorValue(value: string, format: ColorFormat): string {
  const color = parseColor(value) ?? toRgb(safeColor(undefined))
  if (!color) return '#000000'
  const rgb = toRgb(color)

  switch (format) {
    case 'hex':
      return formatHex(color).toUpperCase()
    case 'rgb':
      return `rgb(${Math.round((rgb?.r ?? 0) * 255)}, ${Math.round((rgb?.g ?? 0) * 255)}, ${Math.round(
        (rgb?.b ?? 0) * 255,
      )})`
    case 'hsl': {
      const hsl = toHsl(color)
      return `hsl(${round(hsl?.h ?? 0, 1)}, ${round((hsl?.s ?? 0) * 100, 1)}%, ${round(
        (hsl?.l ?? 0) * 100,
        1,
      )}%)`
    }
    case 'oklch': {
      const converted = toOklch(color)
      return `oklch(${round(converted?.l ?? 0, 4)} ${round(converted?.c ?? 0, 4)} ${round(
        Number.isFinite(converted?.h) ? normalizeHue(converted?.h ?? 0) : 0,
        1,
      )})`
    }
  }
}

function numericParts(value: string): number[] | null {
  const body = value
    .trim()
    .replace(/^[a-z]+\s*\(/i, '')
    .replace(/\)\s*$/, '')
    .replace(/%/g, ' ')
    .trim()
  if (!body) return null
  const parts = body
    .split(/[\s,/]+/)
    .filter(Boolean)
    .map(Number)
  return parts.length === 3 && parts.every(Number.isFinite) ? parts : null
}

export function parseColorValue(value: string, format: ColorFormat): string | null {
  const trimmed = value.trim()
  if (!trimmed) return null
  if (format === 'hex') return normalizeColor(trimmed)

  const parts = numericParts(trimmed)
  if (!parts) return null

  if (format === 'rgb') {
    const [r, g, b] = parts
    if ([r, g, b].some((channel) => channel < 0 || channel > 255)) return null
    const rgb = toRgb({ mode: 'rgb', r: r / 255, g: g / 255, b: b / 255 })
    return rgb ? formatHex(rgb) : null
  }

  if (format === 'hsl') {
    const [h, s, l] = parts
    if (s < 0 || s > 100 || l < 0 || l > 100) return null
    const hsl = toRgb({ mode: 'hsl', h: normalizeHue(h), s: s / 100, l: l / 100 })
    return hsl ? formatHex(hsl) : null
  }

  const [l, c, h] = parts
  if (l < 0 || l > 1 || c < 0) return null
  return hexFromOklch(l, c, normalizeHue(h))
}

export function colorToHsv(value: string): HsvValues {
  const hsv = toHsv(safeColor(value))
  return {
    h: Number.isFinite(hsv?.h) ? normalizeHue(hsv?.h ?? 0) : 0,
    s: clamp(hsv?.s ?? 0, 0, 1),
    v: clamp(hsv?.v ?? 0, 0, 1),
  }
}

export function colorFromHsv(values: HsvValues): string {
  const color: Color = {
    mode: 'hsv',
    h: normalizeHue(values.h),
    s: clamp(values.s, 0, 1),
    v: clamp(values.v, 0, 1),
  }
  return formatHex(toRgb(color) ?? { mode: 'rgb', r: 0, g: 0, b: 0 })
}
