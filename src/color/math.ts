export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

export function normalizeHue(hue: number): number {
  if (!Number.isFinite(hue)) return 0
  return ((hue % 360) + 360) % 360
}

export function shortestHueDistance(from: number, to: number): number {
  const delta = normalizeHue(to) - normalizeHue(from)
  if (delta > 180) return delta - 360
  if (delta < -180) return delta + 360
  return delta
}
