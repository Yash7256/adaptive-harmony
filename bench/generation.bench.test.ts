import { appendFileSync } from 'node:fs'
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
  it('records reproducible full-palette generation measurements without machine-specific limits', () => {
    const warmupIterations = 25
    const sampleCount = 15
    const iterationsPerSample = 50

    for (let index = 0; index < warmupIterations; index++) generatePalette(config)

    const samples: number[] = []
    for (let sample = 0; sample < sampleCount; sample++) {
      const started = performance.now()
      for (let iteration = 0; iteration < iterationsPerSample; iteration++) generatePalette(config)
      samples.push((performance.now() - started) / iterationsPerSample)
    }

    const sorted = [...samples].sort((a, b) => a - b)
    const report = {
      benchmark: 'palette-generation-v2',
      runtime: { node: process.version, platform: process.platform, arch: process.arch },
      config,
      warmupIterations,
      iterationsPerSample,
      sampleCount,
      samplesMsPerOperation: samples,
      summaryMsPerOperation: { min: sorted[0], median: percentile(samples, 0.5), p95: percentile(samples, 0.95), max: sorted.at(-1), mean: samples.reduce((sum, value) => sum + value, 0) / samples.length },
    }
    const line = JSON.stringify(report)
    console.info(`BENCHMARK_REPORT ${line}`)
    if (process.env.BENCHMARK_REPORT_PATH) appendFileSync(process.env.BENCHMARK_REPORT_PATH, `${line}\n`)
    expect(samples.every((value) => Number.isFinite(value) && value > 0)).toBe(true)
  })
})
