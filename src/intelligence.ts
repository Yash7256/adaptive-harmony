import { validateConfig } from './config'
import { configFailureDiagnostic, PaletteEngineError, toPaletteFailureDiagnostic } from './failures'
import {
  diagnoseContrastPairs,
  diagnoseSemanticDistinction,
  type ContrastDiagnostic,
  type SemanticDistinctionDiagnostic,
} from './diagnostics'
import { clamp, deltaEOkLab, hexFromOklch, oklchInfo, parseColor, shortestHueDistance } from './gamut'
import { deriveBasesV2 } from './harmony'
import { generatePalette, resolveEngineVersion } from './palette'
import { resolveRandomSeed } from './random'
import type { GeneratedPalette, HarmonyMode, PaletteConfig, PaletteMode } from './types'
import { SCALE_ROLES, SEMANTIC_NAMES, SHADES } from './types'

export type Industry =
  | 'technology'
  | 'finance'
  | 'healthcare'
  | 'education'
  | 'ecommerce'
  | 'gaming'
  | 'food-beverage'
  | 'media-entertainment'
  | 'travel-hospitality'

export type UseCase =
  | 'saas-dashboard'
  | 'marketing-website'
  | 'ecommerce-storefront'
  | 'mobile-application'
  | 'enterprise-application'
  | 'data-visualization'
  | 'landing-page'
  | 'content-platform'

export type VisualTone = 'calm' | 'professional' | 'approachable' | 'modern' | 'expressive'
export type SaturationPreference = 'restrained' | 'balanced' | 'vivid'
export type ContrastPreference = 'standard' | 'high'
export type EnergyPreference = 'low' | 'moderate' | 'high'

export interface GenerationContext {
  industry?: Industry
  useCase?: UseCase
  preferences?: {
    visualTone?: VisualTone
    saturation?: SaturationPreference
    contrast?: ContrastPreference
    energy?: EnergyPreference
  }
}

export type EvaluationDimension = 'contrast' | 'harmony' | 'distinguishability' | 'coherence'
export type CandidateWeights = Record<EvaluationDimension, number>
export type CandidateScores = CandidateWeights & { overall: number }
export type ScoringVersion = keyof typeof SCORING_CONFIGS
export type FinalConstraintStatus = 'passed' | 'failed' | 'unverified'

export interface GenerationConstraints {
  /** Optional hard minimum WCAG contrast ratio across evaluated foreground/background pairs. */
  minimumTextContrast?: number
  /** Optional hard minimum OKLab delta E across all semantic pairs. */
  minimumSemanticSeparation?: number
}

export interface GenerationRequest {
  /** Unsigned 32-bit generation seed. Omitted seeds use the engine's existing crypto-first resolution. */
  seed?: number
  /** Candidate count. Defaults to five, or a context-derived count when context is supplied. */
  candidateCount?: number
  mode?: PaletteMode
  context?: GenerationContext
  constraints?: GenerationConstraints
  /** Choose a generated candidate by its stable id, after constraints are applied. */
  selectedCandidateId?: string
}

export interface PaletteCandidate {
  id: string
  seed: number
  palette: GeneratedPalette
  generationMetadata: {
    engineVersion: 2
    harmonyMode: HarmonyMode
    mode: PaletteMode
  }
}

export type CandidateDiagnostic =
  | { kind: 'contrast'; diagnostic: ContrastDiagnostic }
  | { kind: 'semantic'; diagnostic: SemanticDistinctionDiagnostic }

export interface CandidateEvaluation {
  candidateId: string
  scores: CandidateScores
  weights: CandidateWeights
  passedConstraints: boolean
  constraintFailures: string[]
  diagnostics: CandidateDiagnostic[]
  /** `candidate` scores generated output; `post-overrides` scores the final edited palette. */
  stage: 'candidate' | 'post-overrides'
  rank?: number
}

export interface RankedPaletteCandidate extends PaletteCandidate {
  evaluation: CandidateEvaluation
}

export interface CandidateSelectionExplanation {
  selectedCandidateId: string
  summary: string
  reasons: Array<{
    dimension: EvaluationDimension
    score: number
    explanation: string
  }>
  tradeoffs: string[]
}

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

export interface GenerationMetadata {
  schemaVersion: 1
  generationId: string
  baseSeed: number
  candidateSeed: number | null
  selectedCandidateId: string | null
  candidateCount: number
  engineVersion: 2
  scoringVersion: number
  scoringWeights: CandidateWeights
  mode: PaletteMode
  configurationFingerprint: string
  hardConstraints: GenerationConstraints
  context?: GenerationContext
}

export type IntelligentGenerationResult =
  | {
      status: 'selected'
      selectedCandidate: RankedPaletteCandidate
      /** Pre-override evaluation of the selected candidate (determines selection eligibility). */
      candidateEvaluation: CandidateEvaluation
      candidates: RankedPaletteCandidate[]
      finalConfig: PaletteConfig
      finalPalette: GeneratedPalette
      /** Post-override evaluation of the final user-visible palette. */
      finalEvaluation: CandidateEvaluation
      /**
       * Whether the final palette (after manual overrides) satisfies configured hard constraints:
       * - `'passed'`     — all configured constraints are verified and met
       * - `'failed'`     — at least one configured constraint failed or the palette is invalid
       * - `'unverified'` — no definite failure, but at least one contrast constraint could not be
       *                    verified (for example, an estimated Display P3 pair)
       */
      finalConstraintStatus: FinalConstraintStatus
      explanation: CandidateSelectionExplanation
      metadata: GenerationMetadata
    }
  | {
      status: 'no-valid-candidate'
      diagnostic: import('./failures').PaletteFailureDiagnostic
      selectedCandidate: null
      candidateEvaluation: null
      candidates: RankedPaletteCandidate[]
      finalConfig: null
      finalPalette: null
      finalEvaluation: null
      finalConstraintStatus: null
      explanation: null
      metadata: GenerationMetadata
    }

export const MIN_CANDIDATE_COUNT = 2
export const MAX_CANDIDATE_COUNT = 12
export const DEFAULT_CANDIDATE_COUNT = 5
export const SCORING_VERSION = 1 as const

const EVALUATION_DIMENSIONS: readonly EvaluationDimension[] = [
  'contrast',
  'harmony',
  'distinguishability',
  'coherence',
]

/** Versioned base scoring configuration. All dimensions use a 0–1 scale. */
export const SCORING_CONFIGS: Readonly<Record<1, Readonly<CandidateWeights>>> = Object.freeze({
  1: Object.freeze({ contrast: 0.35, harmony: 0.25, distinguishability: 0.2, coherence: 0.2 }),
})

const INDUSTRY_DEFAULTS: Record<Industry, Required<NonNullable<GenerationContext['preferences']>>> = {
  technology: { visualTone: 'modern', saturation: 'balanced', contrast: 'standard', energy: 'moderate' },
  finance: { visualTone: 'professional', saturation: 'restrained', contrast: 'high', energy: 'low' },
  healthcare: { visualTone: 'calm', saturation: 'restrained', contrast: 'high', energy: 'low' },
  education: { visualTone: 'approachable', saturation: 'balanced', contrast: 'standard', energy: 'moderate' },
  ecommerce: { visualTone: 'expressive', saturation: 'vivid', contrast: 'standard', energy: 'high' },
  gaming: { visualTone: 'expressive', saturation: 'vivid', contrast: 'standard', energy: 'high' },
  'food-beverage': { visualTone: 'approachable', saturation: 'vivid', contrast: 'standard', energy: 'high' },
  'media-entertainment': { visualTone: 'expressive', saturation: 'vivid', contrast: 'standard', energy: 'high' },
  'travel-hospitality': { visualTone: 'calm', saturation: 'balanced', contrast: 'standard', energy: 'moderate' },
}

const USE_CASE_DEFAULTS: Record<UseCase, Partial<Required<NonNullable<GenerationContext['preferences']>>>> = {
  'saas-dashboard': { visualTone: 'professional', contrast: 'high', energy: 'moderate' },
  'marketing-website': { visualTone: 'expressive', saturation: 'vivid', energy: 'high' },
  'ecommerce-storefront': { visualTone: 'expressive', saturation: 'vivid', energy: 'high' },
  'mobile-application': { visualTone: 'approachable', contrast: 'high' },
  'enterprise-application': { visualTone: 'professional', contrast: 'high', saturation: 'restrained' },
  'data-visualization': { visualTone: 'modern', contrast: 'high', energy: 'moderate' },
  'landing-page': { visualTone: 'expressive', saturation: 'vivid', energy: 'high' },
  'content-platform': { visualTone: 'approachable', saturation: 'balanced', energy: 'moderate' },
}

const INDUSTRY_WEIGHTS: Partial<Record<Industry, CandidateWeights>> = {
  finance: { contrast: 0.45, harmony: 0.22, distinguishability: 0.13, coherence: 0.2 },
  healthcare: { contrast: 0.4, harmony: 0.2, distinguishability: 0.2, coherence: 0.2 },
  education: { contrast: 0.3, harmony: 0.22, distinguishability: 0.28, coherence: 0.2 },
  ecommerce: { contrast: 0.25, harmony: 0.32, distinguishability: 0.23, coherence: 0.2 },
  gaming: { contrast: 0.2, harmony: 0.22, distinguishability: 0.38, coherence: 0.2 },
  'food-beverage': { contrast: 0.25, harmony: 0.28, distinguishability: 0.27, coherence: 0.2 },
  'media-entertainment': { contrast: 0.2, harmony: 0.36, distinguishability: 0.24, coherence: 0.2 },
  'travel-hospitality': { contrast: 0.27, harmony: 0.3, distinguishability: 0.23, coherence: 0.2 },
}

const USE_CASE_WEIGHTS: Partial<Record<UseCase, CandidateWeights>> = {
  'saas-dashboard': { contrast: 0.4, harmony: 0.24, distinguishability: 0.18, coherence: 0.18 },
  'marketing-website': { contrast: 0.24, harmony: 0.34, distinguishability: 0.24, coherence: 0.18 },
  'ecommerce-storefront': { contrast: 0.25, harmony: 0.32, distinguishability: 0.23, coherence: 0.2 },
  'mobile-application': { contrast: 0.33, harmony: 0.24, distinguishability: 0.24, coherence: 0.19 },
  'enterprise-application': { contrast: 0.4, harmony: 0.22, distinguishability: 0.18, coherence: 0.2 },
  'data-visualization': { contrast: 0.3, harmony: 0.18, distinguishability: 0.36, coherence: 0.16 },
  'landing-page': { contrast: 0.25, harmony: 0.35, distinguishability: 0.22, coherence: 0.18 },
  'content-platform': { contrast: 0.3, harmony: 0.28, distinguishability: 0.22, coherence: 0.2 },
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function hasOwn(value: object, key: PropertyKey): boolean {
  return Object.prototype.hasOwnProperty.call(value, key)
}

function assertOnlyKeys(value: Record<string, unknown>, keys: readonly string[], label: string): void {
  for (const key of Object.keys(value)) {
    if (!keys.includes(key)) throw new TypeError(`${label} contains unsupported field: ${key}`)
  }
}

/** Validates and normalizes the optional context without inventing values for omitted dimensions. */
export function normalizeGenerationContext(value: unknown): GenerationContext | undefined {
  if (value === undefined) return undefined
  if (!isRecord(value)) throw new TypeError('context must be an object when supplied')
  assertOnlyKeys(value, ['industry', 'useCase', 'preferences'], 'context')
  const industries = Object.keys(INDUSTRY_DEFAULTS) as Industry[]
  const useCases = Object.keys(USE_CASE_DEFAULTS) as UseCase[]
  if (value.industry !== undefined && (typeof value.industry !== 'string' || !industries.includes(value.industry as Industry))) {
    throw new TypeError(`unsupported industry: ${String(value.industry)}`)
  }
  if (value.useCase !== undefined && (typeof value.useCase !== 'string' || !useCases.includes(value.useCase as UseCase))) {
    throw new TypeError(`unsupported use case: ${String(value.useCase)}`)
  }
  let preferences: GenerationContext['preferences']
  if (value.preferences !== undefined) {
    if (!isRecord(value.preferences)) throw new TypeError('context.preferences must be an object')
    assertOnlyKeys(value.preferences, ['visualTone', 'saturation', 'contrast', 'energy'], 'context.preferences')
    const enums: Record<string, readonly string[]> = {
      visualTone: ['calm', 'professional', 'approachable', 'modern', 'expressive'],
      saturation: ['restrained', 'balanced', 'vivid'],
      contrast: ['standard', 'high'],
      energy: ['low', 'moderate', 'high'],
    }
    for (const [key, allowed] of Object.entries(enums)) {
      const selected = value.preferences[key]
      if (selected !== undefined && (typeof selected !== 'string' || !allowed.includes(selected))) {
        throw new TypeError(`unsupported context preference ${key}: ${String(selected)}`)
      }
    }
    const normalized = {
      visualTone: value.preferences.visualTone as VisualTone | undefined,
      saturation: value.preferences.saturation as SaturationPreference | undefined,
      contrast: value.preferences.contrast as ContrastPreference | undefined,
      energy: value.preferences.energy as EnergyPreference | undefined,
    }
    if (Object.values(normalized).some((item) => item !== undefined)) preferences = normalized
  }
  return {
    ...(value.industry !== undefined ? { industry: value.industry as Industry } : {}),
    ...(value.useCase !== undefined ? { useCase: value.useCase as UseCase } : {}),
    ...(preferences ? { preferences } : {}),
  }
}

function resolvePreferences(context: GenerationContext | undefined): Required<NonNullable<GenerationContext['preferences']>> {
  const industryDefaults = context?.industry ? INDUSTRY_DEFAULTS[context.industry] : INDUSTRY_DEFAULTS.technology
  const useCaseDefaults = context?.useCase ? USE_CASE_DEFAULTS[context.useCase] : {}
  return {
    ...industryDefaults,
    ...useCaseDefaults,
    ...context?.preferences,
  }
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

function normalizedWeights(weights: CandidateWeights): CandidateWeights {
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

/** Returns the effective preferences and normalized context-sensitive ranking weights. */
export function generationContextProfile(contextValue?: GenerationContext): {
  preferences: Required<NonNullable<GenerationContext['preferences']>>
  weights: CandidateWeights
  defaultCandidateCount: number
} {
  const context = normalizeGenerationContext(contextValue)
  const preferences = resolvePreferences(context)
  let weights: CandidateWeights = context?.useCase
    ? USE_CASE_WEIGHTS[context.useCase] ?? INDUSTRY_WEIGHTS[context.industry ?? 'technology'] ?? SCORING_CONFIGS[1]
    : context?.industry
      ? INDUSTRY_WEIGHTS[context.industry] ?? SCORING_CONFIGS[1]
      : SCORING_CONFIGS[1]
  weights = { ...weights }
  if (preferences.contrast === 'high') weights.contrast += 0.06
  if (preferences.energy === 'high') weights.distinguishability += 0.04
  if (preferences.visualTone === 'expressive') weights.harmony += 0.04
  if (preferences.saturation === 'restrained') weights.coherence += 0.04
  weights = normalizedWeights(weights)
  return {
    preferences,
    weights,
    defaultCandidateCount: preferences.energy === 'high' ? 6 : preferences.energy === 'low' ? 4 : DEFAULT_CANDIDATE_COUNT,
  }
}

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
  const bases = deriveBasesV2(config, seed)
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

function normalizeConstraints(value: unknown): GenerationConstraints {
  if (value === undefined) return {}
  if (!isRecord(value)) throw new TypeError('constraints must be an object')
  assertOnlyKeys(value, ['minimumTextContrast', 'minimumSemanticSeparation'], 'constraints')
  const output: GenerationConstraints = {}
  if (value.minimumTextContrast !== undefined) {
    if (typeof value.minimumTextContrast !== 'number' || !Number.isFinite(value.minimumTextContrast) || value.minimumTextContrast < 1 || value.minimumTextContrast > 21) {
      throw new RangeError('minimumTextContrast must be between 1 and 21')
    }
    output.minimumTextContrast = value.minimumTextContrast
  }
  if (value.minimumSemanticSeparation !== undefined) {
    if (typeof value.minimumSemanticSeparation !== 'number' || !Number.isFinite(value.minimumSemanticSeparation) || value.minimumSemanticSeparation < 0 || value.minimumSemanticSeparation > 1) {
      throw new RangeError('minimumSemanticSeparation must be between 0 and 1')
    }
    output.minimumSemanticSeparation = value.minimumSemanticSeparation
  }
  return output
}

function validateInputConfig(value: PaletteConfig): PaletteConfig {
  const result = validateConfig(value)
  if (!result.valid) {
    const diagnostic = configFailureDiagnostic(result.errors)
    throw new PaletteEngineError(diagnostic)
  }
  if (resolveEngineVersion(result.config) !== 2) {
    throw new PaletteEngineError({
      schemaVersion: 1,
      code: 'PALETTE_UNSUPPORTED_ENGINE_VERSION',
      category: 'version-failure',
      message: 'intelligent candidate generation requires an explicit V2 config; legacy V1 generation is unchanged',
      stage: 'configuration-resolution',
      engineVersion: 1,
      recoverable: true,
      suggestedAction: 'Select engineVersion 2 to generate candidate palettes.',
    })
  }
  return result.config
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
  const diagnostic = toPaletteFailureDiagnostic(error, { stage, engineVersion: 2, category, ...(candidateId ? { candidateId } : {}) })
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

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`
  if (!isRecord(value)) return JSON.stringify(value)
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`
}

function hash32(value: string, initial = 0x811c9dc5): number {
  let hash = initial >>> 0
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash >>> 0
}

function stableFingerprint(value: unknown): string {
  const serialized = stableStringify(value)
  return `${hash32(serialized).toString(16).padStart(8, '0')}${hash32(serialized, 0x9e3779b9).toString(16).padStart(8, '0')}`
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
  const expected = deriveBasesV2(config, seed)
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

function evaluateCandidateV1({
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
    evaluate: evaluateCandidateV1,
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
  const normalizedConfig = validateInputConfig(config)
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
  // is manually overridden, allow `v2.ts` to derive `surface` from the updated `neutral[50]`.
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

function fingerprintConfig(config: PaletteConfig): string {
  return stableFingerprint(config)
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

  const config = validateInputConfig(configValue)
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
    const verificationState = rankedCandidates.some(({ evaluation }) => evaluation.diagnostics.some(({ diagnostic }) => diagnostic.verificationState === 'estimated'))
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
    const diagnostic: import('./failures').PaletteFailureDiagnostic = {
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
    engineVersion: 2,
    overrides: { ...config.overrides },
    extensions: {
      ...config.extensions,
      colorEngineVersion: 2,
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
 * Generates, evaluates, ranks, explains, and materializes a deterministic set of V2 candidates.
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
  const config = validateInputConfig(configValue)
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

/** JSON serialization boundary for persistence layers that store generation metadata separately. */
export function serializeGenerationMetadata(metadata: GenerationMetadata): string {
  return JSON.stringify(metadata)
}

/** Parses and validates JSON metadata returned by a persistence layer. */
export function parseGenerationMetadata(value: string | unknown): GenerationMetadata {
  let parsed: unknown = value
  if (typeof value === 'string') {
    try {
      parsed = JSON.parse(value) as unknown
    } catch {
      throw new TypeError('generation metadata must contain valid JSON')
    }
  }
  if (!isRecord(parsed)) throw new TypeError('generation metadata must be an object')
  const context = normalizeGenerationContext(parsed.context)
  const hardConstraints = normalizeConstraints(parsed.hardConstraints)
  const weights = validateWeights(parsed.scoringWeights)
  const weightTotal = EVALUATION_DIMENSIONS.reduce((sum, dimension) => sum + weights[dimension], 0)
  if (Math.abs(weightTotal - 1) > 1e-9) {
    throw new TypeError('generation metadata scoringWeights must be non-negative and sum to 1')
  }
  if (
    parsed.schemaVersion !== 1
    || parsed.engineVersion !== 2
    || typeof parsed.scoringVersion !== 'number'
    || !Number.isInteger(parsed.scoringVersion)
    || !SUPPORTED_SCORING_VERSIONS.has(parsed.scoringVersion)
    || typeof parsed.generationId !== 'string'
    || !Number.isInteger(parsed.baseSeed) || (parsed.baseSeed as number) < 0 || (parsed.baseSeed as number) > 0xffff_ffff
    || !(parsed.candidateSeed === null || (Number.isInteger(parsed.candidateSeed) && (parsed.candidateSeed as number) >= 0 && (parsed.candidateSeed as number) <= 0xffff_ffff))
    || !(parsed.selectedCandidateId === null || typeof parsed.selectedCandidateId === 'string')
    || !Number.isInteger(parsed.candidateCount) || (parsed.candidateCount as number) < MIN_CANDIDATE_COUNT || (parsed.candidateCount as number) > MAX_CANDIDATE_COUNT
    || (parsed.mode !== 'light' && parsed.mode !== 'dark')
    || typeof parsed.configurationFingerprint !== 'string' || !/^[0-9a-f]{16}$/.test(parsed.configurationFingerprint)
  ) {
    throw new TypeError('generation metadata contains unsupported or invalid fields')
  }
  return {
    schemaVersion: 1,
    generationId: parsed.generationId,
    baseSeed: parsed.baseSeed as number,
    candidateSeed: parsed.candidateSeed as number | null,
    selectedCandidateId: parsed.selectedCandidateId as string | null,
    candidateCount: parsed.candidateCount as number,
    engineVersion: 2,
    scoringVersion: parsed.scoringVersion,
    scoringWeights: weights,
    mode: parsed.mode,
    configurationFingerprint: parsed.configurationFingerprint,
    hardConstraints,
    ...(context ? { context } : {}),
  }
}
