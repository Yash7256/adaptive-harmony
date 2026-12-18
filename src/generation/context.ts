import { assertOnlyKeys, isRecord } from '../core/record'
import { normalizedWeights, SCORING_CONFIGS } from './scoring'
import { DEFAULT_CANDIDATE_COUNT } from './types'
import type {
  CandidateWeights,
  ContrastPreference,
  EnergyPreference,
  GenerationContext,
  Industry,
  SaturationPreference,
  UseCase,
  VisualTone,
} from './types'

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
