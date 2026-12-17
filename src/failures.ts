export type PaletteFailureCategory =
  | 'invalid-input'
  | 'unsupported-configuration'
  | 'version-failure'
  | 'constraint-failure'
  | 'candidate-failure'
  | 'ranking-failure'
  | 'override-failure'
  | 'generation-failure'
  | 'materialization-failure'
  | 'final-validation-failure'
  | 'export-failure'
  | 'resource-failure'

export type PaletteFailureStage =
  | 'input-validation'
  | 'configuration-resolution'
  | 'candidate-generation'
  | 'candidate-evaluation'
  | 'ranking'
  | 'selection'
  | 'override-application'
  | 'final-validation'
  | 'materialization'
  | 'export'

export type PaletteFailureCode =
  | 'PALETTE_INVALID_INPUT'
  | 'PALETTE_UNSUPPORTED_CONFIGURATION'
  | 'PALETTE_UNSUPPORTED_ENGINE_VERSION'
  | 'PALETTE_CONSTRAINT_UNSATISFIED'
  | 'PALETTE_CANDIDATES_REJECTED'
  | 'PALETTE_CANDIDATE_GENERATION_FAILED'
  | 'PALETTE_CANDIDATE_EVALUATION_FAILED'
  | 'PALETTE_RANKING_FAILED'
  | 'PALETTE_MATERIALIZATION_FAILED'
  | 'PALETTE_FINAL_VALIDATION_FAILED'
  | 'PALETTE_INVALID_OVERRIDE'
  | 'PALETTE_GENERATION_FAILED'
  | 'PALETTE_UNEXPECTED_FAILURE'
  | 'PALETTE_EXPORT_FAILED'
  | 'PALETTE_RESOURCE_LIMIT'

export interface PaletteFailureDiagnostic {
  schemaVersion: 1
  code: PaletteFailureCode
  category: PaletteFailureCategory
  message: string
  stage: PaletteFailureStage
  field?: string
  tokenPath?: string
  engineVersion?: 1 | 2
  candidateId?: string
  candidateCount?: number
  constraintFailures?: string[]
  verificationState?: 'verified' | 'estimated' | 'not-evaluated'
  constraint?: { name: string; actual?: number; required?: number }
  recoverable: boolean
  suggestedAction: string
}

/** A public-safe diagnostic plus a private cause for server-side logs. */
export class PaletteEngineError extends Error {
  readonly diagnostic: PaletteFailureDiagnostic
  override readonly cause: unknown

  constructor(diagnostic: PaletteFailureDiagnostic, cause?: unknown) {
    super(diagnostic.message)
    this.name = 'PaletteEngineError'
    this.diagnostic = diagnostic
    this.cause = cause
  }
}

/** Converts an unexpected failure to a safe diagnostic without exposing stacks or secrets. */
export function toPaletteFailureDiagnostic(
  error: unknown,
  context: { stage: PaletteFailureStage; engineVersion?: 1 | 2; category?: PaletteFailureCategory; candidateId?: string },
): PaletteFailureDiagnostic {
  if (error instanceof PaletteEngineError) return error.diagnostic
  const stageDefaults: Record<PaletteFailureStage, { code: PaletteFailureCode; category: PaletteFailureCategory; message: string; suggestedAction: string }> = {
    'input-validation': { code: 'PALETTE_INVALID_INPUT', category: 'invalid-input', message: 'The palette request contains invalid input.', suggestedAction: 'Correct the highlighted input and try again.' },
    'configuration-resolution': { code: 'PALETTE_UNSUPPORTED_CONFIGURATION', category: 'unsupported-configuration', message: 'The palette configuration could not be resolved.', suggestedAction: 'Check the configuration version and supported options.' },
    'candidate-generation': { code: 'PALETTE_CANDIDATE_GENERATION_FAILED', category: 'candidate-failure', message: 'A palette option could not be generated.', suggestedAction: 'Try a supported color and harmony mode, then generate again.' },
    'candidate-evaluation': { code: 'PALETTE_CANDIDATE_EVALUATION_FAILED', category: 'candidate-failure', message: 'A palette option could not be evaluated.', suggestedAction: 'Review the palette constraints and try again.' },
    ranking: { code: 'PALETTE_RANKING_FAILED', category: 'ranking-failure', message: 'Palette options could not be ranked.', suggestedAction: 'Retry generation. If it continues, contact support with the diagnostic code.' },
    selection: { code: 'PALETTE_CANDIDATES_REJECTED', category: 'candidate-failure', message: 'No palette option satisfied the configured constraints.', suggestedAction: 'Relax one or more hard constraints and generate again.' },
    'override-application': { code: 'PALETTE_INVALID_OVERRIDE', category: 'override-failure', message: 'A palette override could not be applied.', suggestedAction: 'Use a supported token path and valid HEX color.' },
    'final-validation': { code: 'PALETTE_FINAL_VALIDATION_FAILED', category: 'final-validation-failure', message: 'The final palette did not pass validation.', suggestedAction: 'Review manual overrides and hard constraints, then try again.' },
    materialization: { code: 'PALETTE_MATERIALIZATION_FAILED', category: 'materialization-failure', message: 'Generated colors could not be saved as reproducible overrides.', suggestedAction: 'Retry generation with the same configuration. If it continues, contact support.' },
    export: { code: 'PALETTE_EXPORT_FAILED', category: 'export-failure', message: 'The palette could not be exported.', suggestedAction: 'Check that the palette contains valid token values and retry.' },
  }
  const defaults = stageDefaults[context.stage]
  return {
    schemaVersion: 1,
    // Callers wrap known stage failures in PaletteEngineError. A raw exception
    // reaching this helper is therefore unexpected and must stay distinguishable.
    code: 'PALETTE_UNEXPECTED_FAILURE',
    category: context.category ?? (context.stage === 'export' ? 'export-failure' : 'generation-failure'),
    message: defaults.message,
    stage: context.stage,
    ...(context.engineVersion ? { engineVersion: context.engineVersion } : {}),
    ...(context.candidateId ? { candidateId: context.candidateId } : {}),
    recoverable: true,
    suggestedAction: defaults.suggestedAction,
  }
}

export function configFailureDiagnostic(errors: readonly string[], engineVersion?: 1 | 2): PaletteFailureDiagnostic {
  const joined = errors.join('; ')
  const unsupportedVersion = /engineVersion|colorEngineVersion/.test(joined)
  const unsupportedConfiguration = /harmonyMode|neutralTint|schemaVersion|unknown config field|themeOverrides/.test(joined)
  const invalidOverride = /invalid override|override [\w.]+ must be a hex|theme override/.test(joined)
  const category: PaletteFailureCategory = unsupportedVersion
    ? 'version-failure'
    : invalidOverride
      ? 'override-failure'
      : unsupportedConfiguration
        ? 'unsupported-configuration'
        : 'invalid-input'
  const code: PaletteFailureCode = unsupportedVersion
    ? 'PALETTE_UNSUPPORTED_ENGINE_VERSION'
    : invalidOverride
      ? 'PALETTE_INVALID_OVERRIDE'
      : unsupportedConfiguration
        ? 'PALETTE_UNSUPPORTED_CONFIGURATION'
        : 'PALETTE_INVALID_INPUT'
  const field = joined.match(/(?:^|; )([\w.]+) (?:must|is|contains|conflicts|unknown)/)?.[1]
  const tokenPath = joined.match(/invalid override key: ([\w.]+)/)?.[1]
    ?? joined.match(/theme override (light|dark)\.([\w.]+) (?:must|has)/)?.slice(1).join('.')
  return {
    schemaVersion: 1,
    code,
    category,
    message: 'The palette configuration is invalid.',
    stage: 'input-validation',
    ...(field ? { field } : {}),
    ...(tokenPath ? { tokenPath } : {}),
    ...(engineVersion ? { engineVersion } : {}),
    recoverable: true,
    suggestedAction: tokenPath
      ? `Use a supported token path and a valid HEX value for ${tokenPath}.`
      : 'Correct the listed configuration fields and submit the palette again.',
  }
}
