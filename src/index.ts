export * from './types'
export {
  PaletteEngineError,
  configFailureDiagnostic,
  toPaletteFailureDiagnostic,
  type PaletteFailureCategory,
  type PaletteFailureCode,
  type PaletteFailureDiagnostic,
  type PaletteFailureStage,
} from './failures'
export {
  MAX_CONFIG_BYTES,
  parseConfig,
  validateV2ThemeOverrides,
  validateConfig,
  type ConfigValidationResult,
} from './config'

export {
  clamp,
  convertColorSpace,
  deltaEOkLab,
  fitChroma,
  hexFromOklch,
  isInGamut,
  isInP3Gamut,
  maxChroma,
  normalizeColor,
  normalizeHue,
  maxP3Chroma,
  oklchInfo,
  oklchString,
  p3FromOklch,
  p3String,
  parseColor,
  safeColor,
  shortestHueDistance,
  type ColorSpace,
  type OklchValues,
} from './gamut'

export {
  apca,
  contrastCheck,
  contrastPasses,
  contrastRatio,
  contrastValue,
  readableTextColor,
  relativeLuminance,
  solveLightness,
  suggestFix,
  wcagRatio,
} from './contrast'

export {
  colorFromHsv,
  formatColorValue,
  parseColorValue,
  colorToHsv,
} from './format'

export { generatePaletteV1, deriveBasesV1, fromOklchValuesV1, toOklchValuesV1 } from './v1'
export { HARMONY_SHIFTS, deriveBasesV2 } from './harmony'
export { SEMANTIC_HUES, generateSemanticV2, semanticDeficiencyDeltaE } from './semantic'
export {
  diagnoseColorVisionPairs,
  diagnoseContrastPairs,
  diagnoseSemanticDistinction,
  simulateColorVision,
  type ColorVisionDeficiency,
  type ColorVisionDiagnostic,
  type ColorVisionPairInput,
  type ContrastDiagnostic,
  type ContrastDiagnosticStatus,
  type ContrastCalculationColorSpace,
  type ContrastPairInput,
  type ContrastRequirement,
  type ContrastVerificationState,
  type DiagnosticStatus,
  type SemanticDistinctionDiagnostic,
} from './diagnostics'
export { deriveNeutralV2 } from './neutral'
export { DARK_BACKGROUND_LIGHTNESS, DARK_SHADE_LIGHTNESS, darkSurfaces } from './dark'
export {
  LIGHT_SHADE_LIGHTNESS,
  applyScaleOverrides,
  buildScale,
  scaleTextColors,
  type BuildScaleOptions,
} from './scale'
export { generatePaletteV2, generateDarkPalette } from './v2'
export { generatePalette, resolveEngineVersion } from './palette'
export { generateRandomPaletteConfig, type RandomPaletteOptions, type RandomPaletteResult } from './random'
export {
  DEFAULT_CANDIDATE_COUNT,
  MAX_CANDIDATE_COUNT,
  MIN_CANDIDATE_COUNT,
  SCORING_CONFIGS,
  SCORING_STRATEGIES,
  SCORING_VERSION,
  SUPPORTED_SCORING_VERSIONS,
  deriveCandidateSeed,
  evaluatePaletteCandidate,
  generationContextProfile,
  generateIntelligentPalette,
  normalizeGenerationContext,
  parseGenerationMetadata,
  rankCandidateEvaluations,
  reproduceIntelligentGeneration,
  resolveConstraintStatus,
  resolveScoringStrategy,
  serializeGenerationMetadata,
  validateWeights,
  type CandidateDiagnostic,
  type CandidateEvaluation,
  type CandidateScores,
  type CandidateSelectionExplanation,
  type CandidateWeights,
  type EnergyPreference,
  type EvaluationDimension,
  type FinalConstraintStatus,
  type GenerationConstraints,
  type GenerationContext,
  type GenerationMetadata,
  type GenerationRequest,
  type Industry,
  type IntelligentGenerationResult,
  type PaletteCandidate,
  type RankedPaletteCandidate,
  type SaturationPreference,
  type ScoringStrategy,
  type ScoringStrategyInput,
  type ScoringVersion,
  type UseCase,
  type VisualTone,
} from './intelligence'

export {
  colorForSelection,
  isEdited,
  isRoleEdited,
  isRoleLocked,
  keysForRole,
  overrideKeyFor,
  regenerateUnlocked,
  resetOverride,
  setOverride,
  setRoleBase,
  toggleRoleLock,
} from './mutations'

export * from './export'

import { hexFromOklch, oklchInfo } from './gamut'
import { resolveEngineVersion } from './palette'
import type { PaletteConfig } from './types'

/** Converts OKLCH UI values to a gamut-fitted HEX color. */
export function fromOklchValues(values: { l: number; c: number; h: number }): string {
  return hexFromOklch(values.l, values.c, values.h)
}

/** Reads OKLCH values from any parseable color string. */
export function toOklchValues(value: string): { l: number; c: number; h: number } {
  return oklchInfo(value)
}

/** True when a config uses the v2 engine, including persisted extension values. */
export function usesV2(config: PaletteConfig): boolean {
  return resolveEngineVersion(config) === 2
}
