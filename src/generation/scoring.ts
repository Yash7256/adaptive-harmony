import {
  diagnoseContrastPairs,
  diagnoseSemanticDistinction,
} from '../accessibility/diagnostics'
import { deltaEOkLab, oklchInfo, parseColor } from '../color/color-space'
import { clamp, shortestHueDistance } from '../color/math'
import { assertOnlyKeys, hasOwn, isRecord } from '../core/record'
import type { GeneratedPalette, PaletteConfig, PaletteMode } from '../core/types'
import { SCALE_ROLES, SEMANTIC_NAMES, SHADES } from '../core/types'
import { validateConfig } from '../validation/config'
import { configFailureDiagnostic, PaletteEngineError } from '../validation/failures'
import { deriveBases } from '../palette/harmony'
import { normalizeConstraints } from './constraints'
import type { GenerationConstraints } from './constraints'
import type {
  CandidateDiagnostic,
  CandidateEvaluation,
  CandidateScores,
  CandidateWeights,
  EvaluationDimension,
  FinalConstraintStatus,
  PaletteCandidate,
} from './types'

export const SCORING_VERSION = 1 as const

export const EVALUATION_DIMENSIONS: readonly EvaluationDimension[] = [
  'contrast',
  'harmony',
  'distinguishability',
  'coherence',
]

/** Versioned base scoring configuration. All dimensions use a 0–1 scale. */
export const SCORING_CONFIGS: Readonly<Record<1, Readonly<CandidateWeights>>> = Object.freeze({
  1: Object.freeze({ contrast: 0.35, harmony: 0.25, distinguishability: 0.2, coherence: 0.2 }),
})

export type ScoringVersion = keyof typeof SCORING_CONFIGS

export interface ScoringStrategyInput {
  candidate: PaletteCandidate
  config: PaletteConfig
  constraints: GenerationConstraints
  weights: CandidateWeights
  stage: CandidateEvaluation['stage']
}

export interface ScoringStrategy {
  readonly version: number
  readonly defaultWeights: Readonly<CandidateWeights>
  readonly evaluate: (input: ScoringStrategyInput) => CandidateEvaluation
}

/**
 * Validates externally-supplied scoring weights before normalization.
 *
 * Defaulting and validation policy:
 * - Omitting the `weights` argument in `evaluatePaletteCandidate()` defaults to the selected
 *   scoring version's default weights (`SCORING_STRATEGIES[version].defaultWeights`).
 * - When a `weights` object is supplied, all four dimensions (`contrast`, `harmony`,
 *   `distinguishability`, `coherence`) are required; missing or unexpected keys are rejected.
 * - Every weight must be a finite, non-negative number (`>= 0`).
 * - The total across all four dimensions must be finite and strictly positive (`> 0`).
 */
export function validateWeights(weights: unknown): CandidateWeights {
  if (!isRecord(weights)) throw new TypeError('scoring weights must be an object')
  assertOnlyKeys(weights, EVALUATION_DIMENSIONS, 'scoring weights')
  for (const dimension of EVALUATION_DIMENSIONS) {
    if (!hasOwn(weights, dimension)) {
      throw new TypeError(`scoring weights missing required field: ${dimension}`)
    }
    const value = weights[dimension]
    if (typeof value !== 'number') {
      throw new TypeError(`scoring weight ${dimension} must be a number, got ${typeof value}`)
    }
    if (!Number.isFinite(value)) {
      throw new TypeError(`scoring weight ${dimension} must be finite, got ${value}`)
    }
    if (value < 0) {
      throw new TypeError(`scoring weight ${dimension} must be non-negative, got ${value}`)
    }
  }
  const total = EVALUATION_DIMENSIONS.reduce((sum, dimension) => sum + (weights[dimension] as number), 0)
  if (!Number.isFinite(total) || total <= 0) {
    throw new TypeError('scoring weights must have a finite positive total')
  }
  return {
    contrast: weights.contrast as number,
    harmony: weights.harmony as number,
    distinguishability: weights.distinguishability as number,
    coherence: weights.coherence as number,
  }
}

export function normalizedWeights(weights: CandidateWeights): CandidateWeights {
  const total = EVALUATION_DIMENSIONS.reduce((sum, dimension) => sum + weights[dimension], 0)
  if (!Number.isFinite(total) || total <= 0) {
    throw new TypeError('scoring weights must have a finite positive total')
  }
  if (Math.abs(total - 1) <= 4 * Number.EPSILON) {
    return { ...weights }
  }
  const output = {} as CandidateWeights
  for (const dimension of EVALUATION_DIMENSIONS) {
    output[dimension] = weights[dimension] / total
  }
  return output
}

/** Validates a generation input config, throwing a structured diagnostic on failure. */
export function validateCandidateConfig(value: PaletteConfig): PaletteConfig {
  const result = validateConfig(value)
  if (!result.valid) {
    const diagnostic = configFailureDiagnostic(result.errors)
    throw new PaletteEngineError(diagnostic)
  }
  return result.config
}

function roundScore(value: number): number {
  return Math.round(clamp(Number.isFinite(value) ? value : 0, 0, 1) * 1_000_000) / 1_000_000
}

function isPaletteValid(palette: GeneratedPalette, mode: PaletteMode): boolean {
  if (!isRecord(palette) || !isRecord(palette.meta) || !isRecord(palette.textOn) || !isRecord(palette.semantic)) return false
  if (palette.engineVersion !== 2 || palette.meta.engineVersion !== 2 || palette.meta.mode !== mode) return false
  for (const role of SCALE_ROLES) {
    if (!isRecord(palette[role]) || !isRecord(palette.textOn[role])) return false
    for (const shade of SHADES) {
      if (!parseColor(palette[role]?.[shade]) || !parseColor(palette.textOn?.[role]?.[shade])) return false
    }
  }
  return SEMANTIC_NAMES.every((name) => Boolean(parseColor(palette.semantic?.[name])))
    && Boolean(parseColor(palette.meta.background))
    && Boolean(parseColor(palette.meta.surface))
}

function harmonyScore(palette: GeneratedPalette, config: PaletteConfig, seed: number): number {
  const expected = deriveBases(config, seed)
  const scores = (['secondary', 'accent'] as const).map((role) => {
    const expectedHue = oklchInfo(expected[role]).h
    const actualHue = oklchInfo(palette[role][500], expectedHue).h
    const error = Math.abs(shortestHueDistance(expectedHue, actualHue))
    return 1 - Math.min(error / 180, 1)
  })
  // Monochrome expects equal hue; its chroma may approach zero, so hue is only a weak signal.
  if (config.harmonyMode === 'monochrome') return roundScore(scores.reduce((sum, value) => sum + value, 0) / scores.length)
  const actualPrimaryHue = oklchInfo(palette.primary[500]).h
  const primaryHue = oklchInfo(expected.primary).h
  const primaryError = Math.abs(shortestHueDistance(primaryHue, actualPrimaryHue))
  const baseScore = scores.reduce((sum, value) => sum + value, 0) / scores.length
  return roundScore(baseScore * 0.85 + (1 - Math.min(primaryError / 180, 1)) * 0.15)
}

function paletteDiagnostics(palette: GeneratedPalette): CandidateDiagnostic[] {
  const theme = palette.meta.mode
  const contrastPairs = SCALE_ROLES.map((role) => ({
    id: `${role}-500-on-background`,
    theme,
    foregroundToken: `${role}.500`,
    foreground: palette[role][500],
    backgroundToken: 'tokens.background',
    background: palette.meta.background,
    requirement: 'aa-normal-text' as const,
  }))
  for (const role of SCALE_ROLES) {
    contrastPairs.push({
      id: `text-on-${role}-500`,
      theme,
      foregroundToken: `text-on-${role}.500`,
      foreground: palette.textOn[role][500],
      backgroundToken: `${role}.500`,
      background: palette[role][500],
      requirement: 'aa-normal-text' as const,
    })
  }
  for (const name of SEMANTIC_NAMES) {
    contrastPairs.push({
      id: `semantic-${name}-on-background`,
      theme,
      foregroundToken: `semantic.${name}`,
      foreground: palette.semantic[name],
      backgroundToken: 'tokens.background',
      background: palette.meta.background,
      requirement: 'aa-normal-text' as const,
    })
  }
  return [
    ...diagnoseContrastPairs(contrastPairs).map((diagnostic) => ({ kind: 'contrast' as const, diagnostic })),
    ...diagnoseSemanticDistinction(palette.semantic, theme).map((diagnostic) => ({ kind: 'semantic' as const, diagnostic })),
  ]
}

function normalizedDelta(value: number | null, target: number): number {
  return value === null || !Number.isFinite(value) ? 0 : clamp(value / target, 0, 1)
}

function evaluateCandidateVersion1({
  candidate,
  config: normalizedConfig,
  constraints,
  weights: safeWeights,
  stage,
}: ScoringStrategyInput): CandidateEvaluation {
  const valid = isRecord(candidate.palette)
    && candidate.generationMetadata.engineVersion === 2
    && candidate.generationMetadata.harmonyMode === normalizedConfig.harmonyMode
    && (candidate.generationMetadata.mode === 'light' || candidate.generationMetadata.mode === 'dark')
    && Number.isInteger(candidate.seed)
    && candidate.seed >= 0
    && candidate.seed <= 0xffff_ffff
    && isPaletteValid(candidate.palette, candidate.generationMetadata.mode)
  const diagnostics = valid ? paletteDiagnostics(candidate.palette) : []
  const contrast = diagnostics
    .filter((item): item is Extract<CandidateDiagnostic, { kind: 'contrast' }> => item.kind === 'contrast')
  const semantic = diagnostics
    .filter((item): item is Extract<CandidateDiagnostic, { kind: 'semantic' }> => item.kind === 'semantic')
  const verifiedContrast = contrast
    .filter(({ diagnostic }) => diagnostic.verificationState === 'verified' && diagnostic.value !== null)
    .map(({ diagnostic }) => diagnostic.value!)
  const contrastScore = verifiedContrast.length
    ? verifiedContrast.reduce((sum, value) => sum + clamp((value - 1) / 6, 0, 1), 0) / verifiedContrast.length
    : 0

  const harmony = valid ? harmonyScore(candidate.palette, normalizedConfig, candidate.seed) : 0
  const roleDeltas: number[] = []
  if (valid) for (const [first, second] of [
    ['primary', 'secondary'], ['primary', 'accent'], ['secondary', 'accent'],
  ] as const) {
    roleDeltas.push(deltaEOkLab(candidate.palette[first][500], candidate.palette[second][500]))
  }
  const semanticDeltas = semantic.map(({ diagnostic }) => diagnostic.deltaE ?? 0)
  const distinguishabilityValues = [...roleDeltas, ...semanticDeltas]
  const distinguishability = valid && distinguishabilityValues.length
    ? distinguishabilityValues.reduce((sum, value) => sum + normalizedDelta(value, 0.18), 0) / distinguishabilityValues.length
    : 0

  let monotonicPairs = 0
  let totalPairs = 0
  let chromaExcess = 0
  if (valid) {
    for (const role of SCALE_ROLES) {
      let previous = Number.POSITIVE_INFINITY
      let previousChroma: number | null = null
      for (const shade of SHADES) {
        const info = oklchInfo(candidate.palette[role][shade])
        if (info.l < previous) monotonicPairs += 1
        if (previousChroma !== null) chromaExcess += Math.max(0, Math.abs(info.c - previousChroma) - 0.12)
        previous = info.l
        previousChroma = info.c
        totalPairs += 1
      }
    }
  }
  const monotonicScore = totalPairs ? monotonicPairs / totalPairs : 0
  const chromaContinuityScore = totalPairs
    ? clamp(1 - (chromaExcess / totalPairs) * 5, 0, 1)
    : 0
  const coherence = valid ? monotonicScore * 0.7 + chromaContinuityScore * 0.3 : 0

  const scores: CandidateScores = {
    contrast: roundScore(contrastScore),
    harmony: roundScore(harmony),
    distinguishability: roundScore(distinguishability),
    coherence: roundScore(coherence),
    overall: 0,
  }
  scores.overall = roundScore(
    scores.contrast * safeWeights.contrast
      + scores.harmony * safeWeights.harmony
      + scores.distinguishability * safeWeights.distinguishability
      + scores.coherence * safeWeights.coherence,
  )

  const constraintFailures: string[] = []
  if (!valid) constraintFailures.push('candidate palette contains invalid or incomplete V2 colors')
  if (contrast.some(({ diagnostic }) => diagnostic.status === 'invalid')) constraintFailures.push('one or more contrast pairs are invalid')
  if (semantic.some(({ diagnostic }) => diagnostic.status === 'invalid')) constraintFailures.push('one or more semantic pairs are invalid')
  if (constraints.minimumTextContrast !== undefined) {
    const textPairs = contrast.filter(({ diagnostic }) => diagnostic.id.startsWith('text-on-'))
    const hasFailedVerified = textPairs.some(
      ({ diagnostic }) =>
        diagnostic.verificationState === 'verified'
        && (diagnostic.value === null || diagnostic.value < constraints.minimumTextContrast!),
    )
    const hasUnverified = textPairs.some(({ diagnostic }) => diagnostic.verificationState !== 'verified')
    if (hasFailedVerified) {
      constraintFailures.push(`minimumTextContrast ${constraints.minimumTextContrast} was not met`)
    }
    if (hasUnverified) {
      constraintFailures.push('minimumTextContrast could not be verified for every pair')
    }
  }
  if (
    constraints.minimumSemanticSeparation !== undefined
    && semantic.some(({ diagnostic }) => diagnostic.deltaE === null || diagnostic.deltaE < constraints.minimumSemanticSeparation!)
  ) {
    constraintFailures.push(`minimumSemanticSeparation ${constraints.minimumSemanticSeparation} was not met`)
  }

  return {
    candidateId: candidate.id,
    scores,
    weights: safeWeights,
    passedConstraints: constraintFailures.length === 0,
    constraintFailures,
    diagnostics,
    stage,
  }
}

/**
 * Versioned scoring strategy registry.
 *
 * Compatibility contract:
 * - Candidate generation (`engineVersion`) and scoring (`scoringVersion`) are independent.
 * - Each scoring version is registered explicitly with its evaluation algorithm and default weights.
 * - `reproduceIntelligentGeneration()` selects the evaluator matching `metadata.scoringVersion`
 *   and applies `metadata.scoringWeights`, so historical records remain reproducible even if
 *   `SCORING_VERSION` or default weights change in future releases.
 * - Unsupported scoring versions are rejected explicitly with a `TypeError`.
 */
export const SCORING_STRATEGIES: Readonly<Record<number, ScoringStrategy>> = Object.freeze({
  1: Object.freeze({
    version: 1,
    defaultWeights: SCORING_CONFIGS[1],
    evaluate: evaluateCandidateVersion1,
  }),
})

/** All scoring versions supported by the current engine release. */
export const SUPPORTED_SCORING_VERSIONS: ReadonlySet<number> = new Set(
  Object.keys(SCORING_STRATEGIES).map(Number),
)

/** Resolves an explicit scoring strategy by version, rejecting unsupported versions. */
export function resolveScoringStrategy(
  scoringVersion: number,
  strategies: Readonly<Record<number, ScoringStrategy>> = SCORING_STRATEGIES,
): ScoringStrategy {
  if (
    typeof scoringVersion !== 'number'
    || !Number.isInteger(scoringVersion)
    || !hasOwn(strategies, scoringVersion)
  ) {
    const supported = Object.keys(strategies)
      .sort((left, right) => Number(left) - Number(right))
      .join(', ')
    throw new TypeError(`unsupported scoring version: ${String(scoringVersion)} (supported: ${supported})`)
  }
  return strategies[scoringVersion]!
}

/** Classifies constraint status while keeping unverified P3 measurements distinct from verified passes/failures. */
export function resolveConstraintStatus(evaluation: CandidateEvaluation): FinalConstraintStatus {
  if (evaluation.passedConstraints) return 'passed'
  const hasUnverified = evaluation.constraintFailures.some((failure) => failure.includes('could not be verified'))
  const hasDefiniteFailure = evaluation.constraintFailures.some((failure) => !failure.includes('could not be verified'))
  if (hasDefiniteFailure) return 'failed'
  return hasUnverified ? 'unverified' : 'failed'
}

/** Evaluates one generated palette using the explicitly selected scoring strategy and shared diagnostics. */
export function evaluatePaletteCandidate(
  candidate: PaletteCandidate,
  config: PaletteConfig,
  constraintsValue: GenerationConstraints = {},
  weights?: CandidateWeights,
  stage: CandidateEvaluation['stage'] = 'candidate',
  scoringVersion: number = SCORING_VERSION,
  strategies: Readonly<Record<number, ScoringStrategy>> = SCORING_STRATEGIES,
): CandidateEvaluation {
  const strategy = resolveScoringStrategy(scoringVersion, strategies)
  const normalizedConfig = validateCandidateConfig(config)
  const constraints = normalizeConstraints(constraintsValue)
  const resolvedWeights = weights === undefined ? strategy.defaultWeights : validateWeights(weights)
  const safeWeights = normalizedWeights(resolvedWeights)
  return strategy.evaluate({
    candidate,
    config: normalizedConfig,
    constraints,
    weights: safeWeights,
    stage,
  })
}

/** Excludes hard-constraint failures, then sorts by score and stable candidate ID. */
export function rankCandidateEvaluations(evaluations: readonly CandidateEvaluation[]): CandidateEvaluation[] {
  const eligible = evaluations
    .filter((evaluation) => evaluation.passedConstraints)
    .sort((left, right) =>
      right.scores.overall - left.scores.overall
      || right.scores.contrast - left.scores.contrast
      || right.scores.harmony - left.scores.harmony
      || right.scores.distinguishability - left.scores.distinguishability
      || right.scores.coherence - left.scores.coherence
      || left.candidateId.localeCompare(right.candidateId),
    )
  const ranks = new Map(eligible.map((evaluation, index) => [evaluation.candidateId, index + 1]))
  return evaluations.map((evaluation) => {
    const rank = ranks.get(evaluation.candidateId)
    return { ...evaluation, ...(rank !== undefined ? { rank } : { rank: undefined }) }
  })
}
