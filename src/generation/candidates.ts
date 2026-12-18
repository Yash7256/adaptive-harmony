import { hexFromOklch, oklchInfo } from '../color/color-space'
import { clamp } from '../color/math'
import { hasOwn } from '../core/record'
import { resolveRandomSeed } from '../core/seed'
import type { GeneratedPalette, PaletteConfig, PaletteMode } from '../core/types'
import { SCALE_ROLES, SEMANTIC_NAMES, SHADES } from '../core/types'
import { generatePalette } from '../palette/generate'
import { deriveBases } from '../palette/harmony'
import { PaletteEngineError, toPaletteFailureDiagnostic } from '../validation/failures'
import type { PaletteFailureDiagnostic } from '../validation/failures'
import { normalizeConstraints } from './constraints'
import { generationContextProfile, normalizeGenerationContext } from './context'
import type { EnergyPreference, GenerationContext, SaturationPreference, VisualTone } from './types'
import { fingerprintConfig, stableFingerprint } from './metadata'
import {
  EVALUATION_DIMENSIONS,
  evaluatePaletteCandidate,
  normalizedWeights,
  rankCandidateEvaluations,
  resolveConstraintStatus,
  resolveScoringStrategy,
  SCORING_STRATEGIES,
  SCORING_VERSION,
  validateCandidateConfig,
  validateWeights,
} from './scoring'
import type { ScoringStrategy } from './scoring'
import { MAX_CANDIDATE_COUNT, MIN_CANDIDATE_COUNT } from './types'
import type {
  CandidateEvaluation,
  CandidateSelectionExplanation,
  CandidateWeights,
  EvaluationDimension,
  GenerationMetadata,
  GenerationRequest,
  IntelligentGenerationResult,
  PaletteCandidate,
  RankedPaletteCandidate,
} from './types'

function contextFingerprint(context: GenerationContext | undefined): string {
  return stableFingerprint(context ?? {})
}

/** Stable candidate seed derivation. Context changes the stream; candidate index advances it deterministically. */
export function deriveCandidateSeed(baseSeed: number, candidateIndex: number, contextValue?: GenerationContext): number {
  if (!Number.isInteger(baseSeed) || baseSeed < 0 || baseSeed > 0xffff_ffff) {
    throw new RangeError('base seed must be an unsigned 32-bit integer')
  }
  if (!Number.isInteger(candidateIndex) || candidateIndex < 0 || candidateIndex >= MAX_CANDIDATE_COUNT) {
    throw new RangeError(`candidate index must be between 0 and ${MAX_CANDIDATE_COUNT - 1}`)
  }
  const context = normalizeGenerationContext(contextValue)
  const salt = context ? Number.parseInt(contextFingerprint(context).slice(0, 8), 16) >>> 0 : 0
  return (baseSeed + Math.imul(candidateIndex, 0x9e3779b9) + salt) >>> 0
}

function contextualizeConfig(config: PaletteConfig, seed: number, context: GenerationContext | undefined): PaletteConfig {
  if (!context) return config
  const profile = generationContextProfile(context)
  const toneFactor: Record<VisualTone, number> = {
    calm: 0.9,
    professional: 0.92,
    approachable: 0.98,
    modern: 1,
    expressive: 1.1,
  }
  const saturationFactor: Record<SaturationPreference, number> = { restrained: 0.8, balanced: 1, vivid: 1.15 }
  const energyFactor: Record<EnergyPreference, number> = { low: 0.92, moderate: 1, high: 1.08 }
  const chromaFactor = clamp(
    toneFactor[profile.preferences.visualTone] * saturationFactor[profile.preferences.saturation] * energyFactor[profile.preferences.energy],
    0.62,
    1.35,
  )
  const bases = deriveBases(config, seed)
  const baseColors = { ...config.baseColors }

  for (const role of ['secondary', 'accent'] as const) {
    if (config.baseColors[role] !== null) continue
    const source = oklchInfo(bases[role])
    const direction = role === 'secondary' ? -1 : 1
    const contrastAdjustment = profile.preferences.contrast === 'high' ? direction * 0.025 : 0
    const lightness = clamp(source.l + contrastAdjustment, 0.12, 0.88)
    baseColors[role] = hexFromOklch(lightness, source.c * chromaFactor, source.h)
  }

  return { ...config, baseColors }
}

function throwStageFailure(error: unknown, stage: 'candidate-generation' | 'candidate-evaluation' | 'ranking' | 'materialization' | 'final-validation', candidateId?: string): never {
  if (error instanceof PaletteEngineError) throw error
  const category = stage === 'ranking'
    ? 'ranking-failure'
    : stage === 'materialization'
      ? 'materialization-failure'
      : stage === 'final-validation'
        ? 'final-validation-failure'
        : 'candidate-failure'
  const diagnostic = toPaletteFailureDiagnostic(error, { stage, category, ...(candidateId ? { candidateId } : {}) })
  throw new PaletteEngineError(diagnostic, error)
}

function stripPaletteOverrides(config: PaletteConfig): PaletteConfig {
  if (!config.extensions || !hasOwn(config.extensions, 'themeOverrides')) {
    return { ...config, overrides: {} }
  }
  const { themeOverrides: _dropped, ...restExtensions } = config.extensions
  return {
    ...config,
    overrides: {},
    extensions: restExtensions,
  }
}

function materializeThemeMap(
  palette: GeneratedPalette,
  userOverrides: Record<string, string>,
  theme: PaletteMode,
): Record<string, string> {
  const materialized: Record<string, string> = {}

  for (const role of SCALE_ROLES) {
    const baseKey = `${role}.base`
    // If the user authored a manual `{role}.base` override, keep the role unmaterialized
    // so `generatePalette` rebuilds that scale from the user's manual base color.
    if (hasOwn(userOverrides, baseKey)) continue

    materialized[baseKey] = palette[role][500]
    for (const shade of SHADES) {
      const key = `${role}.${shade}`
      if (!hasOwn(userOverrides, key)) materialized[key] = palette[role][shade]
    }
  }

  for (const name of SEMANTIC_NAMES) {
    const key = `semantic.${name}.base`
    if (!hasOwn(userOverrides, key)) materialized[key] = palette.semantic[name]
  }

  if (!hasOwn(userOverrides, 'background.base')) {
    materialized['background.base'] = palette.meta.background
  }

  // In light mode, `surface` derives from `neutral[50]`. When `neutral.base` or `neutral.50`
  // is manually overridden, allow palette generation to derive `surface` from the updated `neutral[50]`.
  const neutral50Overridden = theme === 'light' && (hasOwn(userOverrides, 'neutral.base') || hasOwn(userOverrides, 'neutral.50'))
  if (!hasOwn(userOverrides, 'surface.base') && !neutral50Overridden) {
    materialized['surface.base'] = palette.meta.surface
  }

  return materialized
}

/**
 * Materializes the selected candidate's light and dark palettes into `extensions.themeOverrides`
 * while keeping user-authored `config.overrides` separate and intact.
 */
function materializeThemeOverrides(
  candidateConfig: PaletteConfig,
  candidateSeed: number,
  userOverrides: Record<string, string>,
  primaryMode: PaletteMode,
  primaryPalette: GeneratedPalette,
): Record<'light' | 'dark', Record<string, string>> {
  const lightPalette = primaryMode === 'light' ? primaryPalette : generatePalette(candidateConfig, candidateSeed, 'light')
  const darkPalette = primaryMode === 'dark' ? primaryPalette : generatePalette(candidateConfig, candidateSeed, 'dark')
  return {
    light: materializeThemeMap(lightPalette, userOverrides, 'light'),
    dark: materializeThemeMap(darkPalette, userOverrides, 'dark'),
  }
}

function makeExplanation(
  selected: RankedPaletteCandidate,
  eligible: readonly RankedPaletteCandidate[],
): CandidateSelectionExplanation {
  const dimensions: EvaluationDimension[] = ['contrast', 'harmony', 'distinguishability', 'coherence']
  const contributions = dimensions.map((dimension) => ({
    dimension,
    score: selected.evaluation.scores[dimension],
    contribution: selected.evaluation.scores[dimension] * selected.evaluation.weights[dimension],
  })).sort((left, right) => right.contribution - left.contribution || left.dimension.localeCompare(right.dimension))
  const dimensionCopy: Record<EvaluationDimension, string> = {
    contrast: 'verified foreground/background contrast measurements',
    harmony: 'role-hue alignment with the requested harmony configuration',
    distinguishability: 'measured role and semantic OKLab separation',
    coherence: 'scale lightness ordering and adjacent chroma continuity',
  }
  const reasons = contributions.map(({ dimension, score, contribution }) => ({
    dimension,
    score,
    explanation: `${dimensionCopy[dimension]} scored ${score.toFixed(3)}; its weighted contribution was ${contribution.toFixed(3)}.`,
  }))
  const tradeoffs: string[] = []
  for (const competitor of eligible) {
    if (competitor.id === selected.id) continue
    for (const dimension of dimensions) {
      const selectedScore = selected.evaluation.scores[dimension]
      const competitorScore = competitor.evaluation.scores[dimension]
      if (competitorScore > selectedScore) {
        tradeoffs.push(`${competitor.id} scored higher on ${dimension} (${competitorScore.toFixed(3)} vs ${selectedScore.toFixed(3)}), but ranked lower overall (${competitor.evaluation.scores.overall.toFixed(3)} vs ${selected.evaluation.scores.overall.toFixed(3)}).`)
      }
    }
  }
  return {
    selectedCandidateId: selected.id,
    summary: `Selected ${selected.id} with an overall score of ${selected.evaluation.scores.overall.toFixed(3)} after hard-constraint filtering.`,
    reasons,
    tradeoffs,
  }
}

interface InternalGenerationOptions {
  scoringVersion?: number
  scoringWeights?: CandidateWeights
  scoringStrategies?: Readonly<Record<number, ScoringStrategy>>
}

function generateInternal(
  configValue: PaletteConfig,
  request: GenerationRequest,
  options: InternalGenerationOptions = {},
): IntelligentGenerationResult {
  const scoringStrategies = options.scoringStrategies ?? SCORING_STRATEGIES
  const scoringVersion = options.scoringVersion ?? SCORING_VERSION
  const strategy = resolveScoringStrategy(scoringVersion, scoringStrategies)

  const config = validateCandidateConfig(configValue)
  const context = normalizeGenerationContext(request.context)
  const profile = generationContextProfile(context)
  const mode = request.mode ?? 'light'
  if (mode !== 'light' && mode !== 'dark') throw new TypeError('mode must be light or dark')
  const baseSeed = request.seed ?? resolveRandomSeed()
  if (!Number.isInteger(baseSeed) || baseSeed < 0 || baseSeed > 0xffff_ffff) {
    throw new RangeError('seed must be an unsigned 32-bit integer')
  }
  const candidateCount = request.candidateCount ?? profile.defaultCandidateCount
  if (!Number.isInteger(candidateCount) || candidateCount < MIN_CANDIDATE_COUNT || candidateCount > MAX_CANDIDATE_COUNT) {
    throw new RangeError(`candidateCount must be between ${MIN_CANDIDATE_COUNT} and ${MAX_CANDIDATE_COUNT}`)
  }
  const constraints = normalizeConstraints(request.constraints)
  const weights = options.scoringWeights
    ? normalizedWeights(validateWeights(options.scoringWeights))
    : normalizedWeights(context ? profile.weights : strategy.defaultWeights)
  const configFingerprint = fingerprintConfig(config)
  const cleanBaseConfig = stripPaletteOverrides(config)
  const candidates: RankedPaletteCandidate[] = []

  for (let index = 0; index < candidateCount; index += 1) {
    const seed = deriveCandidateSeed(baseSeed, index, context)
    const candidateConfig = contextualizeConfig(cleanBaseConfig, seed, context)
    const candidateId = `candidate-${String(index + 1).padStart(2, '0')}`
    let candidatePalette: GeneratedPalette
    try {
      candidatePalette = generatePalette(candidateConfig, seed, mode)
    } catch (error) {
      throwStageFailure(error, 'candidate-generation', candidateId)
    }
    const candidate: PaletteCandidate = {
      id: candidateId,
      seed,
      palette: candidatePalette,
      generationMetadata: { engineVersion: 2, harmonyMode: config.harmonyMode, mode },
    }
    let evaluation: CandidateEvaluation
    try {
      evaluation = evaluatePaletteCandidate(
        candidate,
        candidateConfig,
        constraints,
        weights,
        'candidate',
        scoringVersion,
        scoringStrategies,
      )
    } catch (error) {
      throwStageFailure(error, 'candidate-evaluation', candidate.id)
    }
    candidates.push({ ...candidate, evaluation })
  }

  let rankedEvaluations: CandidateEvaluation[]
  try {
    rankedEvaluations = rankCandidateEvaluations(candidates.map(({ evaluation }) => evaluation))
  } catch (error) {
    throwStageFailure(error, 'ranking')
  }
  const evaluationById = new Map(rankedEvaluations.map((evaluation) => [evaluation.candidateId, evaluation]))
  const rankedCandidates = candidates.map((candidate) => ({ ...candidate, evaluation: evaluationById.get(candidate.id)! }))
  const eligible = rankedCandidates
    .filter((candidate) => candidate.evaluation.passedConstraints)
    .sort((left, right) => left.evaluation.rank! - right.evaluation.rank!)
  if (request.selectedCandidateId !== undefined && typeof request.selectedCandidateId !== 'string') {
    throw new TypeError('selectedCandidateId must be a candidate id')
  }
  const chosen = request.selectedCandidateId
    ? eligible.find((candidate) => candidate.id === request.selectedCandidateId)
    : eligible[0]
  if (request.selectedCandidateId && !chosen) {
    throw new RangeError('selectedCandidateId must refer to a candidate that passed the configured constraints')
  }
  const selectedCandidateId = chosen?.id ?? null
  const selectedSeed = chosen?.seed ?? null
  const generationId = `generation-${stableFingerprint({
    configFingerprint,
    baseSeed,
    candidateCount,
    selectedCandidateId,
    selectedSeed,
    mode,
    context,
    constraints,
    scoringVersion,
    weights,
  })}`
  const metadata: GenerationMetadata = {
    schemaVersion: 1,
    generationId,
    baseSeed,
    candidateSeed: selectedSeed,
    selectedCandidateId,
    candidateCount,
    engineVersion: 2,
    scoringVersion,
    scoringWeights: weights,
    mode,
    configurationFingerprint: configFingerprint,
    hardConstraints: constraints,
    ...(context ? { context } : {}),
  }

  if (!chosen) {
    const failedConstraints = [...new Set(rankedCandidates.flatMap(({ evaluation }) => evaluation.constraintFailures))]
    const verificationState = rankedCandidates.some(({ evaluation }) => evaluation.diagnostics.some((entry) => entry.kind === 'contrast' && entry.diagnostic.verificationState === 'estimated'))
      ? 'estimated' as const
      : 'verified' as const
    const candidateDiagnostics = rankedCandidates.flatMap(({ evaluation }) => evaluation.diagnostics)
    const textContrastValues = candidateDiagnostics.flatMap((entry) =>
      entry.kind === 'contrast' && entry.diagnostic.id.startsWith('text-on-') && entry.diagnostic.verificationState === 'verified' && entry.diagnostic.value !== null
        ? [entry.diagnostic.value]
        : [],
    )
    const semanticSeparationValues = candidateDiagnostics.flatMap((entry) =>
      entry.kind === 'semantic' && entry.diagnostic.deltaE !== null ? [entry.diagnostic.deltaE] : [],
    )
    const constraint = constraints.minimumTextContrast !== undefined
      ? { name: 'minimumTextContrast', ...(textContrastValues.length ? { actual: Math.min(...textContrastValues) } : {}), required: constraints.minimumTextContrast }
      : constraints.minimumSemanticSeparation !== undefined
        ? { name: 'minimumSemanticSeparation', ...(semanticSeparationValues.length ? { actual: Math.min(...semanticSeparationValues) } : {}), required: constraints.minimumSemanticSeparation }
        : undefined
    const diagnostic: PaletteFailureDiagnostic = {
      schemaVersion: 1,
      code: 'PALETTE_CANDIDATES_REJECTED',
      category: 'candidate-failure',
      message: verificationState === 'estimated'
        ? 'No palette option satisfied the constraints with verified measurements.'
        : 'No palette option satisfied the configured hard constraints.',
      stage: 'selection',
      engineVersion: 2,
      candidateCount: rankedCandidates.length,
      ...(failedConstraints.length ? { constraintFailures: failedConstraints } : {}),
      ...(verificationState ? { verificationState } : {}),
      ...(constraint ? { constraint } : {}),
      recoverable: true,
      suggestedAction: verificationState === 'estimated'
        ? 'Use colors whose contrast can be verified in sRGB or adjust the constraints; estimated values are not accessibility passes.'
        : 'Relax one or more hard constraints and generate again. Scoring preferences do not override hard constraints.',
    }
    return {
      status: 'no-valid-candidate',
      diagnostic,
      selectedCandidate: null,
      candidateEvaluation: null,
      candidates: rankedCandidates,
      finalConfig: null,
      finalPalette: null,
      finalEvaluation: null,
      finalConstraintStatus: null,
      explanation: null,
      metadata,
    }
  }

  // Overrides are omitted during candidate evaluation. After selection, generated light/dark colors
  // are materialized into `extensions.themeOverrides` while user `overrides` remain distinct and intact,
  // so `generatePalette(finalConfig, 0, mode)` reproduces `finalPalette` without the candidate seed.
  const chosenCandidateConfig = contextualizeConfig(cleanBaseConfig, chosen.seed, context)
  let themeOverrides: Record<'light' | 'dark', Record<string, string>>
  try {
    themeOverrides = materializeThemeOverrides(
      chosenCandidateConfig,
      chosen.seed,
      config.overrides,
      mode,
      chosen.palette,
    )
  } catch (error) {
    throwStageFailure(error, 'materialization', chosen.id)
  }
  const finalConfig: PaletteConfig = {
    ...config,
    overrides: { ...config.overrides },
    extensions: {
      ...config.extensions,
      themeOverrides,
    },
  }
  let finalPalette: GeneratedPalette
  let finalEvaluation: CandidateEvaluation
  try {
    finalPalette = generatePalette(finalConfig, 0, mode)
    finalEvaluation = evaluatePaletteCandidate(
      { ...chosen, palette: finalPalette },
      chosenCandidateConfig,
      constraints,
      weights,
      'post-overrides',
      scoringVersion,
      scoringStrategies,
    )
  } catch (error) {
    throwStageFailure(error, 'final-validation', chosen.id)
  }
  const finalConstraintStatus = resolveConstraintStatus(finalEvaluation)

  return {
    status: 'selected',
    selectedCandidate: chosen,
    candidateEvaluation: chosen.evaluation,
    candidates: rankedCandidates,
    finalConfig,
    finalPalette,
    finalEvaluation,
    finalConstraintStatus,
    explanation: makeExplanation(chosen, eligible),
    metadata,
  }
}

/**
 * Generates, evaluates, ranks, explains, and materializes a deterministic candidate set.
 *
 * When a candidate passes pre-override constraints, `status` is `'selected'`, `finalConfig`
 * materializes the selected light/dark palette into `extensions.themeOverrides` while preserving
 * user-authored `overrides`, and `finalEvaluation` / `finalConstraintStatus` report post-override
 * validity independently without mutating or discarding user overrides.
 */
export function generateIntelligentPalette(
  config: PaletteConfig,
  request: GenerationRequest = {},
): IntelligentGenerationResult {
  return generateInternal(config, request)
}

/**
 * Replays a generation from its unchanged saved config and separate generation metadata.
 *
 * Historical compatibility: uses `metadata.scoringVersion` and `metadata.scoringWeights` from
 * the recorded metadata rather than substituting the latest scoring version or weights.
 */
export function reproduceIntelligentGeneration(
  configValue: PaletteConfig,
  metadata: GenerationMetadata,
  scoringStrategies: Readonly<Record<number, ScoringStrategy>> = SCORING_STRATEGIES,
): IntelligentGenerationResult {
  if (metadata.schemaVersion !== 1 || metadata.engineVersion !== 2) {
    throw new TypeError('unsupported generation metadata schema or engine version')
  }
  resolveScoringStrategy(metadata.scoringVersion, scoringStrategies)
  const scoringWeights = validateWeights(metadata.scoringWeights)
  const weightTotal = EVALUATION_DIMENSIONS.reduce((sum, dimension) => sum + scoringWeights[dimension], 0)
  if (Math.abs(weightTotal - 1) > 1e-9) {
    throw new TypeError('generation metadata scoringWeights must sum to 1')
  }
  const config = validateCandidateConfig(configValue)
  if (fingerprintConfig(config) !== metadata.configurationFingerprint) {
    throw new TypeError('saved config does not match the generation metadata fingerprint')
  }
  const result = generateInternal(
    config,
    {
      seed: metadata.baseSeed,
      candidateCount: metadata.candidateCount,
      mode: metadata.mode,
      context: metadata.context,
      constraints: metadata.hardConstraints,
      ...(metadata.selectedCandidateId ? { selectedCandidateId: metadata.selectedCandidateId } : {}),
    },
    {
      scoringVersion: metadata.scoringVersion,
      scoringWeights,
      scoringStrategies,
    },
  )
  if (
    result.metadata.generationId !== metadata.generationId
    || result.metadata.selectedCandidateId !== metadata.selectedCandidateId
    || result.metadata.candidateSeed !== metadata.candidateSeed
  ) {
    throw new Error('generation replay did not reproduce the recorded selection')
  }
  return result
}
