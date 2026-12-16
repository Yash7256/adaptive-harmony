import { describe, expect, it } from 'vitest'
import { generateIntelligentPalette, type PaletteConfig } from '../src/index'

const config: PaletteConfig = {
  schemaVersion: 1,
  engineVersion: 2,
  baseColors: { primary: '#1769aa', secondary: null, accent: null },
  harmonyMode: 'analogous',
  overrides: {},
  locks: [],
  themeModes: { light: true, dark: true },
  neutralTint: 'cool',
}

function percentile(values: number[], fraction: number): number {
  const sorted = [...values].sort((left, right) => left - right)
  return sorted[Math.ceil(fraction * sorted.length) - 1]!
}

function benchmark(candidateCount: number): number[] {
  const samples: number[] = []
  for (let sample = 0; sample < 7; sample += 1) {
    const start = performance.now()
    const result = generateIntelligentPalette(config, { seed: 101, candidateCount, context: { industry: 'technology' } })
    samples.push(performance.now() - start)
    if (result.status === 'selected') expect(result.selectedCandidate.palette.engineVersion).toBe(2)
  }
  return samples
}

describe('candidate generation benchmark', () => {
  it('records selection time for default and maximum candidate counts', () => {
    for (const [label, count] of [['default', 5], ['maximum', 12]] as const) {
      generateIntelligentPalette(config, { seed: 101, candidateCount: count, context: { industry: 'technology' } })
      const samples = benchmark(count)
      const average = samples.reduce((sum, value) => sum + value, 0) / samples.length
      const median = percentile(samples, 0.5)
      const p95 = percentile(samples, 0.95)
      console.info(`Candidate benchmark (${label}, n=${count}, 7 samples): average=${average.toFixed(2)}ms median=${median.toFixed(2)}ms p95=${p95.toFixed(2)}ms`)
      expect(samples.every((value) => Number.isFinite(value) && value > 0)).toBe(true)
    }
  })
})
