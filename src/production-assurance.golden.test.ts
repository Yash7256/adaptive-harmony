import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  generateIntelligentPalette,
  generatePalette,
  type HarmonyMode,
  type PaletteConfig,
} from './index'

const fixturePath = resolve(import.meta.dirname, '../fixtures/production-assurance.golden.json')
const modes: HarmonyMode[] = ['analogous', 'complementary', 'triadic', 'split-complementary', 'tetradic', 'monochrome']
const shades = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950] as const
const roles = ['primary', 'secondary', 'accent', 'neutral'] as const

type FixtureCase = {
  id: string
  config: PaletteConfig
  seed: number
  context?: { industry: 'technology'; useCase: 'saas-dashboard' }
  candidateCount?: number
  selectedCandidateId?: string
  candidateIds?: string[]
  candidates?: Array<{ id: string; seed: number; expected: Record<'light' | 'dark', Record<string, string>> }>
  materializedConfig?: PaletteConfig
  expected: Record<'light' | 'dark', Record<string, string>>
}

function configFor(engineVersion: 1 | 2, harmonyMode: HarmonyMode, overrides: Record<string, string> = {}): PaletteConfig {
  return {
    schemaVersion: 1,
    ...(engineVersion === 1 ? {} : { engineVersion }),
    baseColors: { primary: '#f97316', secondary: null, accent: null },
    harmonyMode,
    overrides,
    locks: [],
    themeModes: { light: true, dark: true },
    neutralTint: 'warm',
  }
}

function canonicalTokens(config: PaletteConfig, seed: number, mode: 'light' | 'dark') {
  const palette = generatePalette(config, seed, mode)
  const tokens: Record<string, string> = {}
  for (const role of roles) {
    tokens[`roles.${role}.base`] = palette[role][500]
    for (const shade of shades) tokens[`roles.${role}.${shade}`] = palette[role][shade]
  }
  for (const name of ['success', 'warning', 'error', 'info'] as const) tokens[`semantic.${name}`] = palette.semantic[name]
  tokens['tokens.background'] = palette.meta.background
  tokens['tokens.surface'] = palette.meta.surface
  return tokens
}

function createCases(): FixtureCase[] {
  const cases: FixtureCase[] = []
  for (const engineVersion of [1, 2] as const) {
    for (const harmonyMode of modes) {
      const config = configFor(engineVersion, harmonyMode)
      cases.push({
        id: `${harmonyMode}-v${engineVersion}-default-seed`,
        config,
        seed: 0,
        expected: {
          light: canonicalTokens(config, 0, 'light'),
          dark: canonicalTokens(config, 0, 'dark'),
        },
      })
    }
  }

  for (const harmonyMode of modes) {
    const config = configFor(2, harmonyMode)
    cases.push({
      id: `${harmonyMode}-v2-seed-7`,
      config,
      seed: 7,
      expected: {
        light: canonicalTokens(config, 7, 'light'),
        dark: canonicalTokens(config, 7, 'dark'),
      },
    })
  }

  const overrideConfig: PaletteConfig = {
    ...configFor(2, 'triadic', {
      'primary.600': '#c2410c',
      'semantic.success.base': '#16803c',
      'background.base': '#fffaf5',
    }),
    extensions: {
      colorEngineVersion: 2,
      industry: 'technology',
      useCase: 'saas-dashboard',
      themeOverrides: {
        dark: { 'surface.base': '#1f2937', 'semantic.info.base': '#38bdf8' },
      },
    },
  }
  cases.push({
    id: 'triadic-v2-manual-overrides-and-context',
    config: overrideConfig,
    seed: 0,
    context: { industry: 'technology', useCase: 'saas-dashboard' },
    expected: {
      light: canonicalTokens(overrideConfig, 0, 'light'),
      dark: canonicalTokens(overrideConfig, 0, 'dark'),
    },
  })

  const intelligentConfig = configFor(2, 'analogous', { 'semantic.success.base': '#16803c' })
  const intelligent = generateIntelligentPalette(intelligentConfig, {
    seed: 41,
    candidateCount: 5,
    mode: 'light',
    context: {
      industry: 'technology',
      useCase: 'saas-dashboard',
      preferences: { visualTone: 'professional', saturation: 'balanced', contrast: 'standard', energy: 'moderate' },
    },
  })
  if (intelligent.status !== 'selected') throw new Error('Golden intelligent-generation case must select a candidate')
  cases.push({
    id: 'v2-intelligent-selected-materialized',
    config: intelligentConfig,
    materializedConfig: intelligent.finalConfig,
    seed: 41,
    context: { industry: 'technology', useCase: 'saas-dashboard' },
    candidateCount: intelligent.candidates.length,
    selectedCandidateId: intelligent.selectedCandidate.id,
    candidateIds: intelligent.candidates.map(({ id }) => id),
    candidates: intelligent.candidates.map(({ id, seed }) => ({
      id,
      seed,
      expected: {
        light: canonicalTokens(configFor(2, 'analogous', { 'semantic.success.base': '#16803c' }), seed, 'light'),
        dark: canonicalTokens(configFor(2, 'analogous', { 'semantic.success.base': '#16803c' }), seed, 'dark'),
      },
    })),
    expected: {
      light: canonicalTokens(intelligent.finalConfig, 41, 'light'),
      dark: canonicalTokens(intelligent.finalConfig, 41, 'dark'),
    },
  })
  return cases
}

describe('production assurance golden contract', () => {
  it('generates authoritative canonical fixtures when explicitly requested', () => {
    if (process.env.UPDATE_PRODUCTION_ASSURANCE_GOLDEN !== '1') return
    const fixture = { schemaVersion: 1, tokenContract: 'roles.<role>.{base,50..950}; semantic.<name>; tokens.{background,surface}', cases: createCases() }
    mkdirSync(dirname(fixturePath), { recursive: true })
    writeFileSync(fixturePath, `${JSON.stringify(fixture, null, 2)}\n`)
  })

  it('keeps all engine versions, harmonies, themes, seeds and overrides stable', () => {
    const fixture = JSON.parse(readFileSync(fixturePath, 'utf8')) as { schemaVersion: number; tokenContract: string; cases: FixtureCase[] }
    expect(fixture.schemaVersion).toBe(1)
    expect(fixture.cases.length).toBe(20)
    expect(fixture.cases.map(({ id }) => id)).toContain('v2-intelligent-selected-materialized')
    for (const scenario of fixture.cases) {
      for (const mode of ['light', 'dark'] as const) {
        expect(
          canonicalTokens(scenario.materializedConfig ?? scenario.config, scenario.seed, mode),
          `${scenario.id} ${mode}`,
        ).toEqual(scenario.expected[mode])
      }
      if (scenario.candidateCount) {
        expect(scenario.candidateIds).toHaveLength(scenario.candidateCount)
        const regenerated = generateIntelligentPalette(scenario.config, {
          seed: scenario.seed,
          candidateCount: scenario.candidateCount,
          mode: 'light',
          context: {
            industry: 'technology',
            useCase: 'saas-dashboard',
            preferences: { visualTone: 'professional', saturation: 'balanced', contrast: 'standard', energy: 'moderate' },
          },
        })
        expect(regenerated.status).toBe('selected')
        if (regenerated.status !== 'selected') continue
        expect(regenerated.selectedCandidate.id).toBe(scenario.selectedCandidateId)
        expect(regenerated.candidates.map(({ id }) => id)).toEqual(scenario.candidateIds)
        expect(regenerated.finalConfig).toEqual(scenario.materializedConfig)
        for (const candidate of regenerated.candidates) {
          const expected = scenario.candidates?.find(({ id }) => id === candidate.id)
          expect(expected).toBeDefined()
          expect(canonicalTokens(scenario.config, candidate.seed, 'light')).toEqual(expected?.expected.light)
          expect(canonicalTokens(scenario.config, candidate.seed, 'dark')).toEqual(expected?.expected.dark)
        }
        expect(scenario.materializedConfig?.extensions?.colorEngineVersion).toBe(2)
      }
    }
  })
})
