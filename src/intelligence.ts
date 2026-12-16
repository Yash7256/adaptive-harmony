import { validateConfig } from './config'
import {
  diagnoseContrastPairs,
  diagnoseSemanticDistinction,
  type ContrastDiagnostic,
  type SemanticDistinctionDiagnostic,
} from './diagnostics'
import { deltaEOkLab, hexFromOklch, oklchInfo, parseColor, shortestHueDistance } from './gamut'
import { deriveBasesV2 } from './harmony'
import { generatePalette, resolveEngineVersion } from './palette'
import { resolveRandomSeed } from './random'
import { clamp } from './gamut'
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

export interface GenerationMetadata {
  schemaVersion: 1
  generationId: string
  baseSeed: number
  candidateSeed: number | null
  selectedCandidateId: string | null
  candidateCount: number
  engineVersion: 2
  scoringVersion: 1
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
      candidates: RankedPaletteCandidate[]
      finalConfig: PaletteConfig
      finalPalette: GeneratedPalette
      finalEvaluation: CandidateEvaluation
      explanation: CandidateSelectionExplanation
      metadata: GenerationMetadata
    }
  | {
      status: 'no-valid-candidate'
      selectedCandidate: null
      candidates: RankedPaletteCandidate[]
      finalConfig: null
      finalPalette: null
      finalEvaluation: null
      explanation: null
      metadata: GenerationMetadata
    }

export const MIN_CANDIDATE_COUNT = 2
export const MAX_CANDIDATE_COUNT = 12
export const DEFAULT_CANDIDATE_COUNT = 5
export const SCORING_VERSION = 1 as const

/** Versioned base scoring configuration. All dimensions use a 0–1 scale. */
export const SCORING_CONFIGS: Readonly<Record<1, Readonly<CandidateWeights>>> = {
  1: { contrast: 0.35, harmony: 0.25, distinguishability: 0.2, coherence: 0.2 },
}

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

function normalizedWeights(weights: CandidateWeights): CandidateWeights {
  const total = Object.values(weights).reduce((sum, weight) => sum + weight, 0)
  const output = {} as CandidateWeights
  for (const dimension of ['contrast', 'harmony', 'distinguishability', 'coherence'] as const) {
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
  const primaryLightness = oklchInfo(bases.primary).l
  const baseColors = { ...config.baseColors }

  for (const role of ['secondary', 'accent'] as const) {
    if (config.baseColors[role] !== null) continue
    const source = oklchInfo(bases[role])
    const direction = role === 'secondary' ? -1 : 1
    const contrastAdjustment = profile.preferences.contrast === 'high' ? direction * 0.025 : 0
    const lightness = clamp(source.l + contrastAdjustment, 0.12, 0.88)
    baseColors[role] = hexFromOklch(lightness, source.c * chromaFactor, source.h)
  }

  // These derived colors become explicit generation inputs, so replay with the recorded
  // candidate seed reproduces the same context-adjusted role anchors.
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
  if (!result.valid) throw new TypeError(`invalid generation config: ${result.errors.join('; ')}`)
  if (resolveEngineVersion(result.config) !== 2) {
    throw new TypeError('intelligent candidate generation requires an explicit V2 config; legacy V1 generation is unchanged')
  }
  return result.config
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

/** Evaluates one generated palette using shared contrast and Delta E infrastructure. */
export function evaluatePaletteCandidate(
  candidate: PaletteCandidate,
  config: PaletteConfig,
  constraintsValue: GenerationConstraints = {},
  weights: CandidateWeights = SCORING_CONFIGS[1],
  stage: CandidateEvaluation['stage'] = 'candidate',
): CandidateEvaluation {
  const normalizedConfig = validateInputConfig(config)
  const constraints = normalizeConstraints(constraintsValue)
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

  const safeWeights = normalizedWeights(weights)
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
    const hasUnverified = textPairs.some(({ diagnostic }) => diagnostic.verificationState !== 'verified')
    if (hasUnverified) constraintFailures.push('minimumTextContrast could not be verified for every pair')
    else if (textPairs.some(({ diagnostic }) => diagnostic.value === null || diagnostic.value < constraints.minimumTextContrast!)) {
      constraintFailures.push(`minimumTextContrast ${constraints.minimumTextContrast} was not met`)
    }
  }
  if (constraints.minimumSemanticSeparation !== undefined && semantic.some(({ diagnostic }) =>
    diagnostic.deltaE === null || diagnostic.deltaE < constraints.minimumSemanticSeparation!,
  )) {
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

function generateInternal(
  configValue: PaletteConfig,
  request: GenerationRequest,
  historicalWeights?: CandidateWeights,
): IntelligentGenerationResult {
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
  const weights = historicalWeights ? normalizedWeights(historicalWeights) : profile.weights
  const configFingerprint = fingerprintConfig(config)
  const candidates: RankedPaletteCandidate[] = []

  for (let index = 0; index < candidateCount; index += 1) {
    const seed = deriveCandidateSeed(baseSeed, index, context)
    const candidateConfig = contextualizeConfig(config, seed, context)
    const candidatePalette = generatePalette({ ...candidateConfig, overrides: {} }, seed, mode)
    const candidate: PaletteCandidate = {
      id: `candidate-${String(index + 1).padStart(2, '0')}`,
      seed,
      palette: candidatePalette,
      generationMetadata: { engineVersion: 2, harmonyMode: config.harmonyMode, mode },
    }
    const evaluation = evaluatePaletteCandidate(candidate, candidateConfig, constraints, weights)
    candidates.push({ ...candidate, evaluation })
  }

  const rankedEvaluations = rankCandidateEvaluations(candidates.map(({ evaluation }) => evaluation))
  const evaluationById = new Map(rankedEvaluations.map((evaluation) => [evaluation.candidateId, evaluation]))
  const rankedCandidates = candidates.map((candidate) => ({ ...candidate, evaluation: evaluationById.get(candidate.id)! }))
  const eligible = rankedCandidates
    .filter((candidate) => candidate.evaluation.passedConstraints)
    .sort((left, right) => left.evaluation.rank! - right.evaluation.rank!)
  const chosen = eligible[0]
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
    scoringVersion: SCORING_VERSION,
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
    scoringVersion: SCORING_VERSION,
    scoringWeights: weights,
    mode,
    configurationFingerprint: configFingerprint,
    hardConstraints: constraints,
    ...(context ? { context } : {}),
  }

  if (!chosen) {
    return {
      status: 'no-valid-candidate',
      selectedCandidate: null,
      candidates: rankedCandidates,
      finalConfig: null,
      finalPalette: null,
      finalEvaluation: null,
      explanation: null,
      metadata,
    }
  }

  // Overrides are intentionally omitted during candidate evaluation and restored only after selection.
  const candidateConfig = contextualizeConfig(config, chosen.seed, context)
  const finalConfig: PaletteConfig = { ...config, overrides: { ...config.overrides } }
  const finalPaletteConfig: PaletteConfig = { ...candidateConfig, overrides: { ...config.overrides } }
  const finalPalette = generatePalette(finalPaletteConfig, chosen.seed, mode)
  const finalEvaluation = evaluatePaletteCandidate({ ...chosen, palette: finalPalette }, candidateConfig, constraints, weights, 'post-overrides')
  return {
    status: 'selected',
    selectedCandidate: chosen,
    candidates: rankedCandidates,
    finalConfig,
    finalPalette,
    finalEvaluation,
    explanation: makeExplanation(chosen, eligible),
    metadata,
  }
}

/** Generates, evaluates, ranks, explains, and materializes a deterministic set of V2 candidates. */
export function generateIntelligentPalette(
  config: PaletteConfig,
  request: GenerationRequest = {},
): IntelligentGenerationResult {
  return generateInternal(config, request)
}

/** Replays a generation from its unchanged saved config and separate generation metadata. */
export function reproduceIntelligentGeneration(
  configValue: PaletteConfig,
  metadata: GenerationMetadata,
): IntelligentGenerationResult {
  if (metadata.schemaVersion !== 1 || metadata.engineVersion !== 2 || metadata.scoringVersion !== SCORING_VERSION) {
    throw new TypeError('unsupported generation metadata schema, engine, or scoring version')
  }
  const config = validateInputConfig(configValue)
  if (fingerprintConfig(config) !== metadata.configurationFingerprint) {
    throw new TypeError('saved config does not match the generation metadata fingerprint')
  }
  const result = generateInternal(config, {
    seed: metadata.baseSeed,
    candidateCount: metadata.candidateCount,
    mode: metadata.mode,
    context: metadata.context,
    constraints: metadata.hardConstraints,
  }, metadata.scoringWeights)
  if (result.metadata.generationId !== metadata.generationId
    || result.metadata.selectedCandidateId !== metadata.selectedCandidateId
    || result.metadata.candidateSeed !== metadata.candidateSeed) {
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
  const weightsValue = parsed.scoringWeights
  if (!isRecord(weightsValue)) throw new TypeError('generation metadata scoringWeights must be an object')
  const weights: CandidateWeights = {
    contrast: weightsValue.contrast as number,
    harmony: weightsValue.harmony as number,
    distinguishability: weightsValue.distinguishability as number,
    coherence: weightsValue.coherence as number,
  }
  const weightValues: number[] = Object.values(weights)
  if (weightValues.some((item) => typeof item !== 'number' || !Number.isFinite(item) || item < 0)
    || Math.abs(weightValues.reduce((sum, item) => sum + (typeof item === 'number' ? item : 0), 0) - 1) > 1e-9) {
    throw new TypeError('generation metadata scoringWeights must be non-negative and sum to 1')
  }
  if (parsed.schemaVersion !== 1 || parsed.engineVersion !== 2 || parsed.scoringVersion !== SCORING_VERSION
    || typeof parsed.generationId !== 'string'
    || !Number.isInteger(parsed.baseSeed) || (parsed.baseSeed as number) < 0 || (parsed.baseSeed as number) > 0xffff_ffff
    || !(parsed.candidateSeed === null || (Number.isInteger(parsed.candidateSeed) && (parsed.candidateSeed as number) >= 0 && (parsed.candidateSeed as number) <= 0xffff_ffff))
    || !(parsed.selectedCandidateId === null || typeof parsed.selectedCandidateId === 'string')
    || !Number.isInteger(parsed.candidateCount) || (parsed.candidateCount as number) < MIN_CANDIDATE_COUNT || (parsed.candidateCount as number) > MAX_CANDIDATE_COUNT
    || (parsed.mode !== 'light' && parsed.mode !== 'dark')
    || typeof parsed.configurationFingerprint !== 'string' || !/^[0-9a-f]{16}$/.test(parsed.configurationFingerprint)) {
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
    scoringVersion: 1,
    scoringWeights: weights as CandidateWeights,
    mode: parsed.mode,
    configurationFingerprint: parsed.configurationFingerprint,
    hardConstraints,
    ...(context ? { context } : {}),
  }
}

