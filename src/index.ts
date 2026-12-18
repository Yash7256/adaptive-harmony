export {
  SCALE_ROLES,
  SEMANTIC_NAMES,
  SHADES,
  type ColorFormat,
  type ColorRole,
  type ColorSelection,
  type ContrastCheck,
  type ContrastMode,
  type ContrastSuggestion,
  type EngineExportFormat,
  type GeneratedPalette,
  type HarmonyMode,
  type HsvValues,
  type NeutralTint,
  type PaletteConfig,
  type PaletteMeta,
  type PaletteMode,
  type Scale,
  type ScaleRole,
  type SemanticName,
  type SemanticRole,
  type Shade,
  type TrackRole,
  type Visibility,
} from './core/types'

export {
  PaletteEngineError,
  configFailureDiagnostic,
  toPaletteFailureDiagnostic,
  type PaletteFailureCategory,
  type PaletteFailureCode,
  type PaletteFailureDiagnostic,
  type PaletteFailureStage,
} from './validation/failures'

export {
  MAX_CONFIG_BYTES,
  parseConfig,
  validateConfig,
  validateThemeOverrides,
  type ConfigValidationResult,
} from './validation/config'

export {
  normalizeHue,
  shortestHueDistance,
} from './color/math'

export {
  fitChroma,
  isInGamut,
  isInP3Gamut,
  maxChroma,
  maxP3Chroma,
} from './color/gamut'

export {
  convertColorSpace,
  deltaEOkLab,
  hexFromOklch,
  normalizeColor,
  oklchInfo,
  oklchString,
  p3FromOklch,
  p3String,
  parseColor,
  safeColor,
  type ColorSpace,
  type OklchValues,
} from './color/color-space'

export {
  apca,
  contrastCheck,
  contrastPasses,
  contrastValue,
  readableTextColor,
  relativeLuminance,
  solveLightness,
  suggestFix,
  wcagRatio,
} from './accessibility/contrast'

export {
  colorFromHsv,
  colorToHsv,
  formatColorValue,
  parseColorValue,
} from './color/format'

export { HARMONY_SHIFTS, deriveBases } from './palette/harmony'
export { SEMANTIC_HUES, generateSemantic, semanticDeficiencyDeltaE } from './palette/semantic'
export { deriveNeutral } from './palette/neutral'
export { DARK_BACKGROUND_LIGHTNESS, DARK_SHADE_LIGHTNESS, darkSurfaces, type DarkSurfaces } from './palette/dark'
export {
  LIGHT_SHADE_LIGHTNESS,
  applyScaleOverrides,
  buildScale,
  scaleTextColors,
  type BuildScaleOptions,
} from './palette/scale'
export { generatePalette } from './palette/generate'
export {
  generateRandomPaletteConfig,
  type RandomPaletteOptions,
  type RandomPaletteResult,
} from './palette/random'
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
} from './palette/mutations'

export {
  diagnoseColorVisionPairs,
  diagnoseContrastPairs,
  diagnoseSemanticDistinction,
  simulateColorVision,
  type ColorVisionDeficiency,
  type ColorVisionDiagnostic,
  type ColorVisionPairInput,
  type ContrastCalculationColorSpace,
  type ContrastDiagnostic,
  type ContrastDiagnosticStatus,
  type ContrastPairInput,
  type ContrastRequirement,
  type ContrastVerificationState,
  type DiagnosticStatus,
  type SemanticDistinctionDiagnostic,
} from './accessibility/diagnostics'

export {
  generationContextProfile,
  normalizeGenerationContext,
} from './generation/context'

export type { GenerationConstraints } from './generation/constraints'

export {
  SCORING_CONFIGS,
  SCORING_STRATEGIES,
  SCORING_VERSION,
  SUPPORTED_SCORING_VERSIONS,
  evaluatePaletteCandidate,
  rankCandidateEvaluations,
  resolveConstraintStatus,
  resolveScoringStrategy,
  validateWeights,
  type ScoringStrategy,
  type ScoringStrategyInput,
  type ScoringVersion,
} from './generation/scoring'

export {
  DEFAULT_CANDIDATE_COUNT,
  MAX_CANDIDATE_COUNT,
  MIN_CANDIDATE_COUNT,
  type CandidateDiagnostic,
  type CandidateEvaluation,
  type CandidateScores,
  type CandidateSelectionExplanation,
  type CandidateWeights,
  type ContrastPreference,
  type EnergyPreference,
  type EvaluationDimension,
  type FinalConstraintStatus,
  type GenerationContext,
  type GenerationMetadata,
  type GenerationRequest,
  type Industry,
  type IntelligentGenerationResult,
  type PaletteCandidate,
  type RankedPaletteCandidate,
  type SaturationPreference,
  type UseCase,
  type VisualTone,
} from './generation/types'

export {
  deriveCandidateSeed,
  generateIntelligentPalette,
  reproduceIntelligentGeneration,
} from './generation/candidates'

export {
  parseGenerationMetadata,
  serializeGenerationMetadata,
} from './generation/metadata'

export * from './export'
