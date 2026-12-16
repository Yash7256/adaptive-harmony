import { describe, expect, it } from 'vitest'
import { generatePalette, type PaletteConfig } from '../src/index'

const config: PaletteConfig = {
  schemaVersion: 1,
  engineVersion: 2,
  baseColors: { primary: '#ff6a00', secondary: null, accent: null },
  harmonyMode: 'analogous',
  overrides: {},
  locks: [],
  themeModes: { light: true, dark: true },
  neutralTint: 'warm',
}

function percentile(values: number[], percentile: number): number {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.ceil(percentile * sorted.length) - 1]!
}

describe('palette generation benchmark', () => {
  it('keeps average full-palette generation below the 10ms target', () => {
    const warmupIterations = 20
    const samples = 9
    const iterationsPerSample = 30

    for (let index = 0; index < warmupIterations; index++) generatePalette(config)

    const timings: number[] = []
    for (let sample = 0; sample < samples; sample++) {
      const started = performance.now()
      for (let iteration = 0; iteration < iterationsPerSample; iteration++) generatePalette(config)
      timings.push((performance.now() - started) / iterationsPerSample)
    }

    const average = timings.reduce((sum, value) => sum + value, 0) / timings.length
    const median = percentile(timings, 0.5)
    const p95 = percentile(timings, 0.95)
    console.info(`Generation benchmark (${samples} samples × ${iterationsPerSample}): average=${average.toFixed(2)}ms median=${median.toFixed(2)}ms p95=${p95.toFixed(2)}ms; target average < 10ms`)
    expect(average).toBeLessThan(10)
  })
})
