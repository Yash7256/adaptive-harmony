import type { ContrastDiagnostic, SemanticDistinctionDiagnostic } from '../accessibility/diagnostics'
import type { GeneratedPalette, HarmonyMode, PaletteConfig, PaletteMode } from '../core/types'
import type { PaletteFailureDiagnostic } from '../validation/failures'
import type { GenerationConstraints } from './constraints'

export const MIN_CANDIDATE_COUNT = 2
export const MAX_CANDIDATE_COUNT = 12
export const DEFAULT_CANDIDATE_COUNT = 5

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
export type FinalConstraintStatus = 'passed' | 'failed' | 'unverified'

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
  scoringVersion: number
  scoringWeights: CandidateWeights
  mode: PaletteMode
  configurationFingerprint: string
  hardConstraints: GenerationConstraints
  context?: GenerationContext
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
      diagnostic: PaletteFailureDiagnostic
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
