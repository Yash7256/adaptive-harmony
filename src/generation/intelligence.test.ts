import { describe, expect, it } from 'vitest'
import {
  DEFAULT_CANDIDATE_COUNT,
  MAX_CANDIDATE_COUNT,
  PaletteEngineError,
  SCALE_ROLES,
  SCORING_CONFIGS,
  SCORING_STRATEGIES,
  SCORING_VERSION,
  SEMANTIC_NAMES,
  SHADES,
  SUPPORTED_SCORING_VERSIONS,
  deriveCandidateSeed,
  evaluatePaletteCandidate,
  generateIntelligentPalette,
  generatePalette,
  generationContextProfile,
  normalizeGenerationContext,
  paletteTokens,
  parseGenerationMetadata,
  rankCandidateEvaluations,
  reproduceIntelligentGeneration,
  resolveConstraintStatus,
  resolveScoringStrategy,
  serializeGenerationMetadata,
  validateConfig,
  validateWeights,
  type CandidateEvaluation,
  type CandidateWeights,
  type GeneratedPalette,
  type GenerationContext,
  type HarmonyMode,
  type PaletteCandidate,
  type PaletteConfig,
  type ScoringStrategy,
} from '../index'

const harmonies: readonly HarmonyMode[] = [
  'analogous', 'complementary', 'triadic', 'split-complementary', 'tetradic', 'monochrome',
]

function config(harmonyMode: HarmonyMode = 'analogous'): PaletteConfig {
  return {
    schemaVersion: 1,
    extensions: { projectTag: 'phase3' },
    baseColors: { primary: '#1769aa', secondary: null, accent: null },
    harmonyMode,
    overrides: {},
    locks: [],
    themeModes: { light: true, dark: true },
    neutralTint: 'cool',
  }
}

const industries: readonly NonNullable<GenerationContext['industry']>[] = [
  'technology', 'finance', 'healthcare', 'education', 'ecommerce', 'gaming',
  'food-beverage', 'media-entertainment', 'travel-hospitality',
]
const useCases: readonly NonNullable<GenerationContext['useCase']>[] = [
  'saas-dashboard', 'marketing-website', 'ecommerce-storefront', 'mobile-application',
  'enterprise-application', 'data-visualization', 'landing-page', 'content-platform',
]

describe('generation intelligence context and candidates', () => {
  it.each(industries)('validates context and generates a valid candidate for industry %s', (industry) => {
    const result = generateIntelligentPalette(config(), { seed: 101, candidateCount: 2, context: { industry } })
    expect(result.status).toBe('selected')
    expect(result.metadata.context?.industry).toBe(industry)
    expect(result.candidates).toHaveLength(2)
    expect(result.candidates.every(({ palette, evaluation }) => palette.engineVersion === 2 && evaluation.passedConstraints)).toBe(true)
  })

  it.each(useCases)('validates context and generates a valid candidate for use case %s', (useCase) => {
    const result = generateIntelligentPalette(config(), { seed: 202, candidateCount: 2, context: { useCase } })
    expect(result.status).toBe('selected')
    expect(result.metadata.context?.useCase).toBe(useCase)
    expect(result.candidates.every(({ palette }) => palette.engineVersion === 2)).toBe(true)
  })

  it('uses the same default single-palette output when no context is supplied', () => {
    const source = config()
    const result = generateIntelligentPalette(source, { seed: 77, candidateCount: 2 })
    expect(result.status).toBe('selected')
    expect(result.candidates[0]?.seed).toBe(77)
    expect(result.candidates[0]?.palette).toEqual(generatePalette(source, 77, 'light'))
    expect(result.metadata.context).toBeUndefined()
    expect(result.metadata.baseSeed).toBe(77)
  })

  it('lets industry and use-case context influence generation and ranking parameters', () => {
    const finance = generateIntelligentPalette(config(), { seed: 91, candidateCount: 3, context: { industry: 'finance' } })
    const gaming = generateIntelligentPalette(config(), { seed: 91, candidateCount: 3, context: { industry: 'gaming' } })
    expect(finance.candidates[0]?.seed).not.toBe(gaming.candidates[0]?.seed)
    expect(finance.candidates[0]?.palette).not.toEqual(gaming.candidates[0]?.palette)
    expect(finance.candidates[0]?.evaluation.weights).not.toEqual(gaming.candidates[0]?.evaluation.weights)
    expect(generationContextProfile({ useCase: 'data-visualization' }).weights.distinguishability)
      .toBeGreaterThan(SCORING_CONFIGS[1].distinguishability)
  })

  it('rejects unsupported context values and malformed context shapes', () => {
    expect(() => normalizeGenerationContext({ industry: 'banking' })).toThrow(/unsupported industry/)
    expect(() => normalizeGenerationContext({ useCase: 'analytics' })).toThrow(/unsupported use case/)
    expect(() => normalizeGenerationContext({ preferences: { saturation: 'extreme' } })).toThrow(/unsupported context preference/)
    expect(() => normalizeGenerationContext({ industry: 'finance', hidden: true })).toThrow(/unsupported field/)
    try {
      generateIntelligentPalette({ ...config(), engineVersion: 1 } as never, { seed: 1 })
      throw new Error('expected intelligent generation to reject an engineVersion field')
    } catch (error) {
      expect(error).toBeInstanceOf(PaletteEngineError)
      expect(error).toMatchObject({ diagnostic: { code: 'PALETTE_UNSUPPORTED_CONFIGURATION' } })
    }
  })

  it('derives stable, distinct candidate seeds from the base seed, index, and context', () => {
    const context = { industry: 'finance' as const, useCase: 'saas-dashboard' as const }
    const first = [0, 1, 2, 3].map((index) => deriveCandidateSeed(42, index, context))
    expect(first).toEqual([0, 1, 2, 3].map((index) => deriveCandidateSeed(42, index, context)))
    expect(new Set(first).size).toBe(4)
    expect(deriveCandidateSeed(42, 0, context)).not.toBe(deriveCandidateSeed(42, 0, { industry: 'gaming' }))
    expect(() => deriveCandidateSeed(-1, 0)).toThrow(/unsigned 32-bit/)
  })

  it('respects bounded candidate counts and produces meaningfully different deterministic alternatives', () => {
    const defaults = generateIntelligentPalette(config(), { seed: 4 })
    expect(defaults.candidates).toHaveLength(DEFAULT_CANDIDATE_COUNT)
    const result = generateIntelligentPalette(config(), { seed: 7, candidateCount: 4 })
    expect(result.candidates).toHaveLength(4)
    expect(result.candidates.map(({ id }) => id)).toEqual(['candidate-01', 'candidate-02', 'candidate-03', 'candidate-04'])
    expect(new Set(result.candidates.map(({ seed }) => seed)).size).toBe(4)
    expect(new Set(result.candidates.map(({ palette }) => palette.primary[500])).size).toBe(1)
    expect(new Set(result.candidates.map(({ palette }) => palette.secondary[500])).size).toBeGreaterThan(1)
    expect(new Set(result.candidates.map(({ palette }) => palette.semantic.success)).size).toBeGreaterThan(1)
    expect(() => generateIntelligentPalette(config(), { seed: 3, candidateCount: 1 })).toThrow(/candidateCount/)
    expect(() => generateIntelligentPalette(config(), { seed: 3, candidateCount: MAX_CANDIDATE_COUNT + 1 })).toThrow(/candidateCount/)
    expect(DEFAULT_CANDIDATE_COUNT).toBe(5)
  })

  it.each(harmonies)('generates candidates for harmony mode %s in light and dark themes', (harmonyMode) => {
    for (const mode of ['light', 'dark'] as const) {
      const result = generateIntelligentPalette(config(harmonyMode), { seed: 13, candidateCount: 2, mode })
      expect(result.status).toBe('selected')
      expect(result.candidates.every((candidate) =>
        candidate.generationMetadata.engineVersion === 2
        && candidate.generationMetadata.harmonyMode === harmonyMode
        && candidate.generationMetadata.mode === mode
        && candidate.palette.meta.mode === mode,
      )).toBe(true)
    }
  })
})

describe('candidate quality evaluation and ranking', () => {
  it('returns finite normalized scores and versioned weights that sum to one', () => {
    const result = generateIntelligentPalette(config(), { seed: 456, candidateCount: 3 })
    for (const candidate of result.candidates) {
      for (const score of Object.values(candidate.evaluation.scores)) {
        expect(Number.isFinite(score)).toBe(true)
        expect(score).toBeGreaterThanOrEqual(0)
        expect(score).toBeLessThanOrEqual(1)
      }
      expect(Object.values(candidate.evaluation.weights).reduce((sum, weight) => sum + weight, 0)).toBeCloseTo(1, 12)
      expect(candidate.evaluation.stage).toBe('candidate')
      expect(candidate.evaluation.diagnostics.some(({ kind }) => kind === 'contrast')).toBe(true)
      expect(candidate.evaluation.diagnostics.some(({ kind }) => kind === 'semantic')).toBe(true)
      const weighted = (['contrast', 'harmony', 'distinguishability', 'coherence'] as const)
        .reduce((sum, dimension) => sum + candidate.evaluation.scores[dimension] * candidate.evaluation.weights[dimension], 0)
      expect(candidate.evaluation.scores.overall).toBeCloseTo(weighted, 6)
    }
    expect(Object.values(SCORING_CONFIGS[1]).reduce((sum, weight) => sum + weight, 0)).toBe(1)
  })

  it('filters hard-constraint failures even if their weighted score is higher', () => {
    const makeEvaluation = (candidateId: string, overall: number, passedConstraints: boolean): CandidateEvaluation => ({
      candidateId,
      scores: { contrast: overall, harmony: overall, distinguishability: overall, coherence: overall, overall },
      weights: { ...SCORING_CONFIGS[1] },
      passedConstraints,
      constraintFailures: passedConstraints ? [] : ['mandatory contrast failed'],
      diagnostics: [],
      stage: 'candidate',
    })
    const ranking = rankCandidateEvaluations([
      makeEvaluation('failed-high-score', 1, false),
      makeEvaluation('eligible-lower-score', 0.6, true),
      makeEvaluation('eligible-tie', 0.6, true),
    ])
    expect(ranking.find(({ candidateId }) => candidateId === 'failed-high-score')?.rank).toBeUndefined()
    expect(ranking.find(({ candidateId }) => candidateId === 'eligible-lower-score')?.rank).toBe(1)
    expect(ranking.find(({ candidateId }) => candidateId === 'eligible-tie')?.rank).toBe(2)
    expect(rankCandidateEvaluations([makeEvaluation('invalid', 1, false)]).every(({ rank }) => rank === undefined)).toBe(true)
  })

  it('returns an explicit no-valid-candidate result when mandatory constraints fail', () => {
    const result = generateIntelligentPalette(config(), {
      seed: 12,
      candidateCount: 3,
      constraints: { minimumTextContrast: 21, minimumSemanticSeparation: 1 },
    })
    expect(result.status).toBe('no-valid-candidate')
    expect(result.selectedCandidate).toBeNull()
    expect(result.finalPalette).toBeNull()
    expect(result.candidates.every(({ evaluation }) => !evaluation.passedConstraints && evaluation.constraintFailures.length > 0)).toBe(true)
    expect(result.metadata.selectedCandidateId).toBeNull()
  })

  it('rejects malformed palettes and keeps estimated P3 contrast from satisfying a hard constraint', () => {
    const result = generateIntelligentPalette(config(), { seed: 21, candidateCount: 2 })
    expect(result.status).toBe('selected')
    const candidate = result.candidates[0]!
    const invalid = {
      ...candidate,
      palette: { ...candidate.palette, semantic: { ...candidate.palette.semantic, success: 'not-a-color' } },
    } as PaletteCandidate
    expect(evaluatePaletteCandidate(invalid, config()).passedConstraints).toBe(false)

    const p3Candidate = {
      ...candidate,
      palette: {
        ...candidate.palette,
        primary: { ...candidate.palette.primary, 500: 'color(display-p3 1 0 0)' },
      },
    } as PaletteCandidate
    const p3Evaluation = evaluatePaletteCandidate(p3Candidate, config(), { minimumTextContrast: 1 })
    const p3Diagnostic = p3Evaluation.diagnostics.find((item) => item.kind === 'contrast' && item.diagnostic.id === 'primary-500-on-background')
    expect(p3Diagnostic?.kind).toBe('contrast')
    if (p3Diagnostic?.kind === 'contrast') {
      expect(p3Diagnostic.diagnostic.verificationState).toBe('estimated')
      expect(p3Diagnostic.diagnostic.status).toBe('estimated')
    }
    expect(p3Evaluation.passedConstraints).toBe(false)
  })

  it('ranks repeated requests deterministically and explains the selected candidate with measured evidence', () => {
    const request = { seed: 808, candidateCount: 5, context: { industry: 'finance' as const, useCase: 'saas-dashboard' as const } }
    const first = generateIntelligentPalette(config(), request)
    const repeated = generateIntelligentPalette(config(), request)
    expect(first).toEqual(repeated)
    expect(first.status).toBe('selected')
    if (first.status !== 'selected') return
    expect(first.explanation.selectedCandidateId).toBe(first.selectedCandidate.id)
    expect(first.explanation.summary).toContain(first.selectedCandidate.id)
    expect(first.explanation.reasons).toHaveLength(4)
    for (const reason of first.explanation.reasons) {
      expect(reason.score).toBe(first.selectedCandidate.evaluation.scores[reason.dimension])
      expect(reason.explanation).toContain(reason.score.toFixed(3))
      expect(reason.explanation).not.toMatch(/accessible|WCAG compliant|certified/i)
    }
    expect(first.explanation.tradeoffs.every((tradeoff) => /scored higher|ranked lower overall/.test(tradeoff))).toBe(true)
  })

  it('selects a requested eligible candidate and reproduces that choice from metadata', () => {
    const source = config()
    const request = { seed: 808, candidateCount: 5 }
    const ranked = generateIntelligentPalette(source, request)
    expect(ranked.status).toBe('selected')
    if (ranked.status !== 'selected') return

    const alternate = ranked.candidates.find((candidate) =>
      candidate.id !== ranked.selectedCandidate.id && candidate.evaluation.passedConstraints,
    )!
    const selected = generateIntelligentPalette(source, { ...request, selectedCandidateId: alternate.id })
    expect(selected.status).toBe('selected')
    if (selected.status !== 'selected') return
    expect(selected.selectedCandidate.id).toBe(alternate.id)
    expect(selected.metadata.selectedCandidateId).toBe(alternate.id)

    const metadata = parseGenerationMetadata(serializeGenerationMetadata(selected.metadata))
    const replay = reproduceIntelligentGeneration(source, metadata)
    expect(replay.status).toBe('selected')
    expect(replay.selectedCandidate?.id).toBe(alternate.id)

    expect(() => generateIntelligentPalette(source, { ...request, selectedCandidateId: 'missing' })).toThrow(RangeError)
    expect(() => generateIntelligentPalette(source, {
      ...request,
      selectedCandidateId: 1 as unknown as string,
    })).toThrow(TypeError)
  })
})

describe('override preservation and generation metadata', () => {
  it('preserves global manual role and semantic overrides while materializing generated colors', () => {
    const source = {
      ...config(),
      overrides: {
        'primary.700': '#123456',
        'secondary.base': '#225577',
        'accent.400': '#bb3366',
        'neutral.900': '#343434',
        'semantic.success.base': '#159447',
      },
    }
    const before = generatePalette(source, 0, 'light')
    const result = generateIntelligentPalette(source, { seed: 67, candidateCount: 3 })
    expect(result.status).toBe('selected')
    if (result.status !== 'selected') return

    // Generated values live in extensions.themeOverrides; manual overrides remain distinct in finalConfig.overrides.
    expect(result.finalConfig.overrides).toEqual(source.overrides)
    const themeOverrides = result.finalConfig.extensions?.themeOverrides as Record<'light' | 'dark', Record<string, string>>
    expect(themeOverrides).toBeDefined()
    for (const key of Object.keys(source.overrides)) {
      expect(key in themeOverrides.light).toBe(false)
      expect(key in themeOverrides.dark).toBe(false)
    }

    // User override values win in the final palette.
    expect(result.finalPalette.primary[700]).toBe('#123456')
    expect(result.finalPalette.secondary).not.toEqual(result.selectedCandidate.palette.secondary)
    expect(result.finalPalette.accent[400]).toBe('#bb3366')
    expect(result.finalPalette.neutral[900]).toBe('#343434')
    expect(result.finalPalette.semantic.success).toBe('#159447')
    expect(result.candidateEvaluation).toEqual(result.selectedCandidate.evaluation)
    expect(result.finalEvaluation.stage).toBe('post-overrides')
    expect(result.finalConstraintStatus).toBe('passed')

    // P1 regression: finalConfig reproduces finalPalette through normal generation without needing the candidate seed.
    const replayedLight = generatePalette(result.finalConfig, 0, 'light')
    const replayedLightAltSeed = generatePalette(result.finalConfig, 9999, 'light')
    expect(replayedLight).toEqual(result.finalPalette)
    expect(paletteTokens(replayedLightAltSeed)).toEqual(paletteTokens(result.finalPalette))
    expect(result.selectedCandidate.palette).not.toEqual(before)

    const repeatedRegeneration = generateIntelligentPalette(result.finalConfig, { seed: 68, candidateCount: 3 })
    expect(repeatedRegeneration.status).toBe('selected')
    if (repeatedRegeneration.status !== 'selected') return
    expect(repeatedRegeneration.finalConfig.overrides).toEqual(source.overrides)
    expect(new Set(repeatedRegeneration.candidates.map(({ palette }) => palette.secondary[500])).size).toBeGreaterThan(1)
  })

  it.each(['light', 'dark'] as const)('preserves the saved global overrides in %s mode independently', (mode) => {
    const source = { ...config(), overrides: { 'primary.300': '#aabbcc', 'semantic.info.base': '#1455bb' } }
    const result = generateIntelligentPalette(source, { seed: 70, candidateCount: 2, mode })
    expect(result.status).toBe('selected')
    if (result.status !== 'selected') return
    expect(result.finalPalette.meta.mode).toBe(mode)
    expect(result.finalPalette.primary[300]).toBe('#aabbcc')
    expect(result.finalPalette.semantic.info).toBe('#1455bb')
    expect(generatePalette(result.finalConfig, 0, mode)).toEqual(result.finalPalette)
  })

  it('keeps the seed and generation metadata separate from the saved color configuration', () => {
    const source = config()
    const result = generateIntelligentPalette(source, {
      seed: 3001,
      candidateCount: 4,
      mode: 'dark',
      context: { industry: 'healthcare', useCase: 'mobile-application' },
    })
    expect(result.status).toBe('selected')
    if (result.status !== 'selected') return
    expect('seed' in result.finalConfig).toBe(false)
    expect('seed' in (result.finalConfig.extensions ?? {})).toBe(false)
    expect('engineVersion' in result.finalConfig).toBe(false)
    expect(result.finalConfig.extensions?.colorEngineVersion).toBeUndefined()
    expect(result.finalConfig.extensions?.projectTag).toBe('phase3')
    expect(result.metadata.baseSeed).toBe(3001)
    expect(result.metadata.candidateSeed).toBe(result.selectedCandidate.seed)
    expect(result.metadata.engineVersion).toBe(2)
    expect(result.metadata.scoringVersion).toBe(1)
    expect(result.metadata.candidateCount).toBe(4)

    const restored = parseGenerationMetadata(serializeGenerationMetadata(result.metadata))
    expect(restored).toEqual(result.metadata)
    const replay = reproduceIntelligentGeneration(source, restored)
    expect(replay).toEqual(result)
    expect(() => reproduceIntelligentGeneration({ ...source, baseColors: { ...source.baseColors, primary: '#d02020' } }, restored))
      .toThrow(/fingerprint/)
    expect(() => parseGenerationMetadata('{broken')).toThrow(/valid JSON/)
  })

  it('resolves and returns a seed when omitted without putting it in palette config', () => {
    const result = generateIntelligentPalette(config(), { candidateCount: 2 })
    expect(result.metadata.baseSeed).toEqual(expect.any(Number))
    expect(result.metadata.baseSeed).toBeGreaterThanOrEqual(0)
    expect(result.metadata.baseSeed).toBeLessThanOrEqual(0xffff_ffff)
    expect('seed' in config()).toBe(false)
  })
})

function expectStrictPaletteTokenEquality(actual: GeneratedPalette, expected: GeneratedPalette): void {
  expect(paletteTokens(actual)).toEqual(paletteTokens(expected))
  for (const role of SCALE_ROLES) {
    for (const shade of SHADES) {
      expect(actual[role][shade], `${role}.${shade}`).toBe(expected[role][shade])
      expect(actual.textOn[role][shade], `textOn.${role}.${shade}`).toBe(expected.textOn[role][shade])
    }
  }
  for (const name of SEMANTIC_NAMES) {
    expect(actual.semantic[name], `semantic.${name}`).toBe(expected.semantic[name])
  }
  expect(actual.meta.background).toBe(expected.meta.background)
  expect(actual.meta.surface).toBe(expected.meta.surface)
  expect(actual.meta.mode).toBe(expected.meta.mode)
  expect(actual.engineVersion).toBe(2)
  expect(actual.wideGamut).toEqual(expected.wideGamut)
}

describe('P1 materialization and canonical reproduction', () => {
  it('materializes selected colors and manual overrides into finalConfig and reproduces light and dark themes via normal generation', () => {
    const source: PaletteConfig = {
      schemaVersion: 1,
      extensions: { projectTag: 'materialization-e2e' },
      baseColors: { primary: '#1769aa', secondary: null, accent: null },
      harmonyMode: 'split-complementary',
      overrides: {
        'primary.700': '#123456',
        'secondary.base': '#225577',
        'accent.400': '#bb3366',
        'neutral.50': '#f4f2ee',
        'neutral.900': '#343434',
        'semantic.success.base': '#159447',
        'background.base': '#fbfbfa',
      },
      locks: ['primary'],
      themeModes: { light: true, dark: true },
      neutralTint: 'warm',
    }

    const result = generateIntelligentPalette(source, {
      seed: 4242,
      candidateCount: 5,
      mode: 'light',
      context: { industry: 'finance', useCase: 'saas-dashboard' },
    })
    expect(result.status).toBe('selected')
    if (result.status !== 'selected') return

    // Config validation and no leaked seed or version-selection fields.
    const validated = validateConfig(result.finalConfig)
    expect(validated.valid).toBe(true)
    expect('engineVersion' in result.finalConfig).toBe(false)
    expect(result.finalConfig.extensions?.colorEngineVersion).toBeUndefined()
    expect(result.finalConfig.extensions?.projectTag).toBe('materialization-e2e')
    expect('seed' in result.finalConfig).toBe(false)
    expect('seed' in (result.finalConfig.extensions ?? {})).toBe(false)

    // Manual edits remain distinguishable in finalConfig.overrides and are never overwritten.
    expect(result.finalConfig.overrides).toEqual(source.overrides)
    const themeOverrides = result.finalConfig.extensions?.themeOverrides as Record<'light' | 'dark', Record<string, string>>
    expect(Object.keys(themeOverrides.light).length).toBeGreaterThan(0)
    expect(Object.keys(themeOverrides.dark).length).toBeGreaterThan(0)
    // Secondary scale is not frozen in themeOverrides because secondary.base is a manual override.
    expect(Object.keys(themeOverrides.light).some((key) => key.startsWith('secondary.'))).toBe(false)
    expect(Object.keys(themeOverrides.dark).some((key) => key.startsWith('secondary.'))).toBe(false)

    // Simulate persistence round-trip and normal generation without candidate seed.
    const savedConfig = JSON.parse(JSON.stringify(result.finalConfig)) as PaletteConfig
    const normalLight = generatePalette(savedConfig, 0, 'light')
    expectStrictPaletteTokenEquality(normalLight, result.finalPalette)
    expect(normalLight).toEqual(result.finalPalette)

    // Verify dark theme also reproduces cleanly and respects dark-mode lightness + manual overrides.
    const darkResult = generateIntelligentPalette(source, {
      seed: 4242,
      candidateCount: 5,
      mode: 'dark',
      context: { industry: 'finance', useCase: 'saas-dashboard' },
    })
    expect(darkResult.status).toBe('selected')
    if (darkResult.status !== 'selected') return
    const normalDarkFromLightSave = generatePalette(savedConfig, 0, 'dark')
    expectStrictPaletteTokenEquality(normalDarkFromLightSave, darkResult.finalPalette)
    expect(normalDarkFromLightSave.primary[50]).not.toBe(normalLight.primary[50])
    expect(normalDarkFromLightSave.meta.surface).not.toBe(normalLight.meta.surface)
    expect(normalDarkFromLightSave.semantic.success).toBe('#159447')
    expect(normalDarkFromLightSave.meta.background).toBe('#fbfbfa')
  })

  it('applies themeOverrides in normal generation and strips them during candidate generation', () => {
    const base: PaletteConfig = {
      schemaVersion: 1,
      baseColors: { primary: '#f97316', secondary: null, accent: null },
      harmonyMode: 'analogous',
      overrides: {},
      locks: [],
      themeModes: { light: true, dark: true },
      neutralTint: 'warm',
    }
    const withExt: PaletteConfig = {
      ...base,
      extensions: { themeOverrides: { light: { 'primary.500': '#000000' } } },
    }
    expect(generatePalette(withExt, 5, 'light').primary[500]).toBe('#000000')
    expect(generatePalette(withExt, 5, 'dark')).toEqual(generatePalette(base, 5, 'dark'))
    const result = generateIntelligentPalette(withExt, { seed: 1, candidateCount: 2 })
    expect(result.status).toBe('selected')
  })
})

describe('P2 historical scoring-version reproduction', () => {
  it('registers current scoring implementation explicitly and reproduces current records', () => {
    expect(SCORING_VERSION).toBe(1)
    expect(SUPPORTED_SCORING_VERSIONS.has(1)).toBe(true)
    expect(SCORING_STRATEGIES[1]?.version).toBe(1)
    expect(SCORING_STRATEGIES[1]?.defaultWeights).toEqual(SCORING_CONFIGS[1])
    expect(resolveScoringStrategy(1)).toBe(SCORING_STRATEGIES[1])

    const source = config('triadic')
    const generated = generateIntelligentPalette(source, {
      seed: 515,
      candidateCount: 4,
      context: { industry: 'education', useCase: 'content-platform' },
    })
    expect(generated.status).toBe('selected')
    if (generated.status !== 'selected') return

    const replayed = reproduceIntelligentGeneration(source, generated.metadata)
    expect(replayed).toEqual(generated)
    if (replayed.status !== 'selected') throw new Error('expected selected')
    expect(replayed.selectedCandidate.id).toBe(generated.selectedCandidate.id)
  })

  it('rejects unsupported scoring versions with explicit typed errors across entrypoints', () => {
    const source = config()
    const generated = generateIntelligentPalette(source, { seed: 99, candidateCount: 3 })
    expect(generated.status).toBe('selected')
    if (generated.status !== 'selected') return

    for (const badVersion of [0, 2, 99, 1.5, Number.NaN]) {
      expect(() => resolveScoringStrategy(badVersion)).toThrow(TypeError)
      expect(() => resolveScoringStrategy(badVersion)).toThrow(/unsupported scoring version/)
      expect(() =>
        evaluatePaletteCandidate(generated.selectedCandidate, source, {}, undefined, 'candidate', badVersion),
      ).toThrow(/unsupported scoring version/)
      expect(() =>
        reproduceIntelligentGeneration(source, { ...generated.metadata, scoringVersion: badVersion }),
      ).toThrow(/unsupported scoring version/)
      expect(() =>
        parseGenerationMetadata({ ...generated.metadata, scoringVersion: badVersion }),
      ).toThrow(/unsupported or invalid/)
    }
  })

  it('evaluates historical scoring-version-1 metadata with recorded weights even when a newer scoring version differs', () => {
    const source = config('complementary')
    const firstScoringResult = generateIntelligentPalette(source, { seed: 777, candidateCount: 5 })
    expect(firstScoringResult.status).toBe('selected')
    if (firstScoringResult.status !== 'selected') return

    // Simulate a future release that introduces scoring version 2 with inverted scoring behavior.
    const mockFutureStrategy: ScoringStrategy = {
      version: 2,
      defaultWeights: { contrast: 0.1, harmony: 0.1, distinguishability: 0.1, coherence: 0.7 },
      evaluate: ({ candidate, config: cfg, constraints, weights, stage }) => {
        const baseline = SCORING_STRATEGIES[1]!.evaluate({ candidate, config: cfg, constraints, weights, stage })
        const invertedOverall = Number((1 - baseline.scores.overall).toFixed(6))
        return {
          ...baseline,
          scores: { ...baseline.scores, overall: invertedOverall },
        }
      },
    }
    const extendedRegistry: Record<number, ScoringStrategy> = {
      1: SCORING_STRATEGIES[1]!,
      2: mockFutureStrategy,
    }

    // Under scoring version 2, a different candidate wins; reproducing scoring-version-1 metadata MUST still select the scoring-version-1 candidate.
    const futureWinner = firstScoringResult.candidates
      .map((candidate) =>
        evaluatePaletteCandidate(candidate, source, {}, mockFutureStrategy.defaultWeights, 'candidate', 2, extendedRegistry),
      )
      .sort((a, b) => b.scores.overall - a.scores.overall)[0]!
    expect(futureWinner.candidateId).not.toBe(firstScoringResult.selectedCandidate.id)

    const historicalReplay = reproduceIntelligentGeneration(source, firstScoringResult.metadata, extendedRegistry)
    expect(historicalReplay.status).toBe('selected')
    if (historicalReplay.status !== 'selected') throw new Error('expected selected')
    expect(historicalReplay.selectedCandidate.id).toBe(firstScoringResult.selectedCandidate.id)
    expect(historicalReplay.metadata.scoringVersion).toBe(1)
    expect(historicalReplay.metadata.scoringWeights).toEqual(firstScoringResult.metadata.scoringWeights)
  })

  it('respects custom recorded scoring weights independently of candidate generation version', () => {
    const source = config()
    const customWeights: CandidateWeights = { contrast: 0.1, harmony: 0.7, distinguishability: 0.1, coherence: 0.1 }
    const baseline = generateIntelligentPalette(source, { seed: 222, candidateCount: 4 })
    expect(baseline.status).toBe('selected')
    if (baseline.status !== 'selected') return

    const reweighted = baseline.candidates.map((candidate) => ({
      ...candidate,
      evaluation: evaluatePaletteCandidate(candidate, source, {}, customWeights, 'candidate', 1),
    }))
    const ranked = rankCandidateEvaluations(reweighted.map((c) => c.evaluation))
    const top = ranked.find((item) => item.rank === 1)!
    const chosen = reweighted.find((c) => c.id === top.candidateId)!
    expect(chosen.evaluation.weights).toEqual(customWeights)
    expect(baseline.metadata.engineVersion).toBe(2)
    expect(baseline.metadata.scoringVersion).toBe(1)

    // Reproduction honors the weights stored in metadata.
    const contextRun = generateIntelligentPalette(source, {
      seed: 222,
      candidateCount: 4,
      context: { industry: 'gaming', useCase: 'data-visualization' },
    })
    expect(contextRun.status).toBe('selected')
    if (contextRun.status !== 'selected') return
    expect(contextRun.metadata.scoringWeights).not.toEqual(SCORING_CONFIGS[1])
    const replayedContext = reproduceIntelligentGeneration(source, contextRun.metadata)
    expect(replayedContext.status).toBe('selected')
    if (replayedContext.status !== 'selected') throw new Error('expected selected')
    expect(replayedContext.selectedCandidate.evaluation.weights).toEqual(contextRun.metadata.scoringWeights)
    expect(replayedContext).toEqual(contextRun)
  })
})

describe('P2 public scoring weight validation', () => {
  it('accepts valid normalized and non-normalized weights and normalizes deterministically to sum to 1', () => {
    const source = config()
    const result = generateIntelligentPalette(source, { seed: 10, candidateCount: 2 })
    expect(result.status).toBe('selected')
    if (result.status !== 'selected') return
    const candidate = result.candidates[0]!

    const normalized = validateWeights({ contrast: 0.4, harmony: 0.3, distinguishability: 0.2, coherence: 0.1 })
    expect(normalized).toEqual({ contrast: 0.4, harmony: 0.3, distinguishability: 0.2, coherence: 0.1 })

    const evalNormalized = evaluatePaletteCandidate(candidate, source, {}, normalized)
    expect(Object.values(evalNormalized.weights).reduce((sum, v) => sum + v, 0)).toBeCloseTo(1, 12)
    expect(Number.isFinite(evalNormalized.scores.overall)).toBe(true)
    expect(evalNormalized.scores.overall).toBeGreaterThanOrEqual(0)
    expect(evalNormalized.scores.overall).toBeLessThanOrEqual(1)

    const unnormalized = { contrast: 7, harmony: 5, distinguishability: 4, coherence: 4 }
    const eval1 = evaluatePaletteCandidate(candidate, source, {}, unnormalized)
    const eval2 = evaluatePaletteCandidate(candidate, source, {}, unnormalized)
    expect(eval1).toEqual(eval2)
    expect(eval1.weights).toEqual({ contrast: 0.35, harmony: 0.25, distinguishability: 0.2, coherence: 0.2 })
    expect(Object.values(eval1.weights).reduce((sum, v) => sum + v, 0)).toBeCloseTo(1, 12)
    expect(Number.isFinite(eval1.scores.overall)).toBe(true)
  })

  it('defaults weights when omitted and rejects missing, unexpected, negative, non-finite, and zero-total weights', () => {
    const source = config()
    const result = generateIntelligentPalette(source, { seed: 10, candidateCount: 2 })
    expect(result.status).toBe('selected')
    if (result.status !== 'selected') return
    const candidate = result.candidates[0]!

    const defaulted = evaluatePaletteCandidate(candidate, source, {}, undefined)
    expect(defaulted.weights).toEqual(SCORING_CONFIGS[1])

    const invalidCases: unknown[] = [
      null,
      'invalid',
      [],
      {},
      { contrast: 0.5, harmony: 0.5, distinguishability: 0 }, // missing coherence
      { contrast: undefined, harmony: 0.5, distinguishability: 0.25, coherence: 0.25 },
      { contrast: 0.4, harmony: 0.3, distinguishability: 0.2, coherence: 0.1, extra: 0.1 }, // unexpected field
      { contrast: -0.1, harmony: 0.5, distinguishability: 0.3, coherence: 0.3 }, // negative
      { contrast: Number.NaN, harmony: 0.5, distinguishability: 0.25, coherence: 0.25 }, // NaN
      { contrast: Number.POSITIVE_INFINITY, harmony: 0.5, distinguishability: 0.25, coherence: 0.25 }, // +Infinity
      { contrast: Number.NEGATIVE_INFINITY, harmony: 0.5, distinguishability: 0.25, coherence: 0.25 }, // -Infinity
      { contrast: 0, harmony: 0, distinguishability: 0, coherence: 0 }, // all-zero
      { contrast: 1e308, harmony: 1e308, distinguishability: 0, coherence: 0 }, // total overflows to Infinity
    ]

    for (const invalid of invalidCases) {
      expect(() => validateWeights(invalid)).toThrow(TypeError)
      expect(() =>
        evaluatePaletteCandidate(candidate, source, {}, invalid as CandidateWeights),
      ).toThrow(TypeError)
    }
  })
})

describe('P2 post-override constraint status handling', () => {
  it('distinguishes valid candidate selection from failing post-override final evaluation without altering manual overrides', () => {
    // Choose a manual override on semantic.warning.base identical to semantic.success.base so semantic separation fails post-overrides.
    const source: PaletteConfig = {
      ...config(),
      overrides: {
        'semantic.success.base': '#159447',
        'semantic.warning.base': '#159447',
      },
    }
    const result = generateIntelligentPalette(source, {
      seed: 67,
      candidateCount: 3,
      constraints: { minimumSemanticSeparation: 0.05 },
    })

    expect(result.status).toBe('selected')
    if (result.status !== 'selected') return

    // Candidate stage passed before manual overrides were applied.
    expect(result.candidateEvaluation.stage).toBe('candidate')
    expect(result.candidateEvaluation.passedConstraints).toBe(true)

    // Final stage failed after manual overrides were applied, and status reflects that explicitly.
    expect(result.finalEvaluation.stage).toBe('post-overrides')
    expect(result.finalEvaluation.passedConstraints).toBe(false)
    expect(result.finalConstraintStatus).toBe('failed')
    expect(result.finalEvaluation.constraintFailures.some((msg) => msg.includes('minimumSemanticSeparation'))).toBe(true)

    // Manual overrides remain preserved untouched in both finalConfig and finalPalette.
    expect(result.finalConfig.overrides).toEqual(source.overrides)
    expect(result.finalPalette.semantic.success).toBe('#159447')
    expect(result.finalPalette.semantic.warning).toBe('#159447')
  })

  it('keeps unverified P3 contrast distinct from verified passes and failures', () => {
    const source = config()
    const result = generateIntelligentPalette(source, { seed: 21, candidateCount: 2 })
    expect(result.status).toBe('selected')
    if (result.status !== 'selected') return

    const candidate = result.candidates[0]!
    const p3OnlyCandidate = {
      ...candidate,
      palette: {
        ...candidate.palette,
        primary: { ...candidate.palette.primary, 500: 'color(display-p3 1 0 0)' },
      },
    } as PaletteCandidate

    const unverifiedEval = evaluatePaletteCandidate(p3OnlyCandidate, source, { minimumTextContrast: 1 })
    expect(unverifiedEval.passedConstraints).toBe(false)
    expect(resolveConstraintStatus(unverifiedEval)).toBe('unverified')
    expect(unverifiedEval.constraintFailures).toEqual(['minimumTextContrast could not be verified for every pair'])

    // When a verified pair ALSO fails alongside an unverified P3 pair, status must be 'failed', not 'unverified'.
    const mixedFailCandidate = {
      ...p3OnlyCandidate,
      palette: {
        ...p3OnlyCandidate.palette,
        textOn: {
          ...p3OnlyCandidate.palette.textOn,
          secondary: { ...p3OnlyCandidate.palette.textOn.secondary, 500: p3OnlyCandidate.palette.secondary[500] },
        },
      },
    } as PaletteCandidate
    const mixedEval = evaluatePaletteCandidate(mixedFailCandidate, source, { minimumTextContrast: 4.5 })
    expect(mixedEval.passedConstraints).toBe(false)
    expect(resolveConstraintStatus(mixedEval)).toBe('failed')
    expect(mixedEval.constraintFailures.length).toBe(2)
  })

  it('keeps candidate evaluation, final evaluation, and constraint status consistent when no candidate is eligible', () => {
    const result = generateIntelligentPalette(config(), {
      seed: 12,
      candidateCount: 3,
      constraints: { minimumTextContrast: 21, minimumSemanticSeparation: 1 },
    })
    expect(result.status).toBe('no-valid-candidate')
    expect(result.selectedCandidate).toBeNull()
    expect(result.candidateEvaluation).toBeNull()
    expect(result.finalEvaluation).toBeNull()
    expect(result.finalConstraintStatus).toBeNull()
    expect(result.finalConfig).toBeNull()
    expect(result.finalPalette).toBeNull()
    expect(result.explanation).toBeNull()
  })
})

describe('Phase 3 full integration regression', () => {
  it.each(harmonies)('executes end-to-end selection, materialization, replay, and strict token equality for %s in light and dark themes', (harmonyMode) => {
    for (const mode of ['light', 'dark'] as const) {
      const source: PaletteConfig = {
        ...config(harmonyMode),
        overrides: {
          'primary.600': '#1d4ed8',
          'semantic.error.base': '#dc2626',
        },
      }
      const context: GenerationContext = {
        industry: mode === 'light' ? 'healthcare' : 'gaming',
        useCase: mode === 'light' ? 'enterprise-application' : 'saas-dashboard',
      }
      const first = generateIntelligentPalette(source, {
        seed: 909,
        candidateCount: mode === 'light' ? 2 : 6,
        mode,
        context,
        constraints: { minimumSemanticSeparation: 0.04 },
      })
      const second = generateIntelligentPalette(source, {
        seed: 909,
        candidateCount: mode === 'light' ? 2 : 6,
        mode,
        context,
        constraints: { minimumSemanticSeparation: 0.04 },
      })

      expect(first).toEqual(second)
      expect(first.status).toBe('selected')
      if (first.status !== 'selected') return

      expect(first.explanation).toEqual(second.status === 'selected' ? second.explanation : null)
      expect(first.finalConstraintStatus).toBe('passed')
      expect(first.finalConfig.overrides).toEqual(source.overrides)
      expect(first.finalPalette.primary[600]).toBe('#1d4ed8')
      expect(first.finalPalette.semantic.error).toBe('#dc2626')

      const replayedFromMetadata = reproduceIntelligentGeneration(
        source,
        parseGenerationMetadata(serializeGenerationMetadata(first.metadata)),
      )
      expect(replayedFromMetadata).toEqual(first)

      const savedConfig = JSON.parse(JSON.stringify(first.finalConfig)) as PaletteConfig
      const generatedNormal = generatePalette(savedConfig, 0, mode)
      expectStrictPaletteTokenEquality(generatedNormal, first.finalPalette)
      expect(generatedNormal).toEqual(first.finalPalette)

      const otherMode = mode === 'light' ? 'dark' : 'light'
      const generatedOther = generatePalette(savedConfig, 0, otherMode)
      expect(generatedOther.meta.mode).toBe(otherMode)
      expect(generatedOther.primary[600]).toBe('#1d4ed8')
      expect(generatedOther.semantic.error).toBe('#dc2626')
    }
  })

  it('supports maximum candidate count (12) end-to-end with deterministic ranking and replay', () => {
    const source = config('tetradic')
    const result = generateIntelligentPalette(source, {
      seed: 1337,
      candidateCount: MAX_CANDIDATE_COUNT,
      context: { industry: 'ecommerce', useCase: 'ecommerce-storefront' },
    })
    expect(result.status).toBe('selected')
    if (result.status !== 'selected') return
    expect(result.candidates).toHaveLength(12)
    const replayed = reproduceIntelligentGeneration(source, result.metadata)
    expect(replayed).toEqual(result)
    expectStrictPaletteTokenEquality(generatePalette(result.finalConfig, 0, 'light'), result.finalPalette)
  })
})


