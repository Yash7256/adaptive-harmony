import { appendFileSync } from 'node:fs'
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
  for (let sample = 0; sample < 15; sample += 1) {
    const start = performance.now()
    for (let iteration = 0; iteration < 5; iteration += 1) {
      const result = generateIntelligentPalette(config, { seed: 101, candidateCount, context: { industry: 'technology' } })
      if (result.status === 'selected') expect(result.selectedCandidate.palette.engineVersion).toBe(2)
    }
    samples.push((performance.now() - start) / 5)
  }
  return samples
}

describe('candidate generation benchmark', () => {
  it('records selection time for default and maximum candidate counts', () => {
    for (const [label, count] of [['default', 5], ['maximum', 12]] as const) {
      for (let warmup = 0; warmup < 10; warmup += 1) generateIntelligentPalette(config, { seed: 101, candidateCount: count, context: { industry: 'technology' } })
      const samples = benchmark(count)
      const sorted = [...samples].sort((a, b) => a - b)
      const report = {
        benchmark: 'intelligent-palette-selection',
        scenario: label,
        candidateCount: count,
        seed: 101,
        context: { industry: 'technology' },
        runtime: { node: process.version, platform: process.platform, arch: process.arch },
        warmupIterations: 10,
        iterationsPerSample: 5,
        sampleCount: samples.length,
        samplesMsPerOperation: samples,
        summaryMsPerOperation: { min: sorted[0], median: percentile(samples, 0.5), p95: percentile(samples, 0.95), max: sorted.at(-1), mean: samples.reduce((sum, value) => sum + value, 0) / samples.length },
      }
      const line = JSON.stringify(report)
      console.info(`BENCHMARK_REPORT ${line}`)
      if (process.env.BENCHMARK_REPORT_PATH) appendFileSync(process.env.BENCHMARK_REPORT_PATH, `${line}\n`)
      expect(samples.every((value) => Number.isFinite(value) && value > 0)).toBe(true)
    }
  })
})
