import { describe, expect, it } from 'vitest'
import {
  DEFAULT_CANDIDATE_COUNT,
  MAX_CANDIDATE_COUNT,
  SCORING_CONFIGS,
  deriveCandidateSeed,
  evaluatePaletteCandidate,
  generationContextProfile,
  generateIntelligentPalette,
  normalizeGenerationContext,
  parseGenerationMetadata,
  rankCandidateEvaluations,
  reproduceIntelligentGeneration,
  serializeGenerationMetadata,
  type CandidateEvaluation,
  type GenerationContext,
  type PaletteCandidate,
} from './intelligence'
import { generatePalette, type HarmonyMode, type PaletteConfig } from './index'

const harmonies: readonly HarmonyMode[] = [
  'analogous', 'complementary', 'triadic', 'split-complementary', 'tetradic', 'monochrome',
]

function config(harmonyMode: HarmonyMode = 'analogous'): PaletteConfig {
  return {
    schemaVersion: 1,
    engineVersion: 2,
    extensions: { colorEngineVersion: 2, projectTag: 'phase3' },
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
  it.each(industries)('validates context and generates a valid V2 candidate for industry %s', (industry) => {
    const result = generateIntelligentPalette(config(), { seed: 101, candidateCount: 2, context: { industry } })
    expect(result.status).toBe('selected')
    expect(result.metadata.context?.industry).toBe(industry)
    expect(result.candidates).toHaveLength(2)
    expect(result.candidates.every(({ palette, evaluation }) => palette.engineVersion === 2 && evaluation.passedConstraints)).toBe(true)
  })

  it.each(useCases)('validates context and generates a valid V2 candidate for use case %s', (useCase) => {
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
    expect(() => generateIntelligentPalette({ ...config(), engineVersion: 1, extensions: { colorEngineVersion: 1 } }, { seed: 1 }))
      .toThrow(/requires an explicit V2 config/)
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

  it.each(harmonies)('generates V2 candidates for harmony mode %s in light and dark themes', (harmonyMode) => {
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
})

describe('override preservation and generation metadata', () => {
  it('preserves global manual role and semantic overrides after selecting a new candidate', () => {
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
    expect(result.finalConfig.overrides).toEqual(source.overrides)
    expect(result.finalPalette.primary[700]).toBe('#123456')
    expect(result.finalPalette.secondary).not.toEqual(result.selectedCandidate.palette.secondary)
    expect(result.finalPalette.accent[400]).toBe('#bb3366')
    expect(result.finalPalette.neutral[900]).toBe('#343434')
    expect(result.finalPalette.semantic.success).toBe('#159447')
    expect(result.finalEvaluation.stage).toBe('post-overrides')
    expect(result.finalPalette).toEqual(generatePalette(result.finalConfig, result.selectedCandidate.seed, 'light'))
    expect(result.selectedCandidate.palette).not.toEqual(before)

    const repeatedRegeneration = generateIntelligentPalette(result.finalConfig, { seed: 68, candidateCount: 3 })
    expect(repeatedRegeneration.status).toBe('selected')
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
    expect('seed' in result.finalConfig).toBe(false)
    expect(result.finalConfig.extensions).toEqual(source.extensions)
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

