import { hexFromOklch, oklchInfo } from '../color/color-space'
import { clamp, normalizeHue } from '../color/math'
import type { Shade } from '../core/types'

export const DARK_BACKGROUND_LIGHTNESS = 0.18

export const DARK_SHADE_LIGHTNESS: Record<Shade, number> = {
  50: 0.42,
  100: 0.38,
  200: 0.34,
  300: 0.31,
  400: 0.28,
  500: 0.25,
  600: 0.22,
  700: 0.19,
  800: 0.16,
  900: 0.13,
  950: 0.1,
}

export interface DarkSurfaces {
  background: string
  surface: string
  elevated: string
  text: string
}

export function darkSurfaces(primary: string): DarkSurfaces {
  const info = oklchInfo(primary)
  const chroma = Math.max(0.006, info.c * 0.08)
  const hue = normalizeHue(info.h + 6)
  return {
    background: hexFromOklch(DARK_BACKGROUND_LIGHTNESS, chroma, hue),
    surface: hexFromOklch(0.23, chroma, hue),
    elevated: hexFromOklch(0.28, chroma, hue),
    text: hexFromOklch(clamp(info.l + 0.24, 0.78, 0.96), Math.max(0.008, chroma), hue),
  }
}
