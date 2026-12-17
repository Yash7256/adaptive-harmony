export type PaletteFailureCategory =
  | 'invalid-input'
  | 'unsupported-configuration'
  | 'version-failure'
  | 'constraint-failure'
  | 'candidate-failure'
  | 'override-failure'
  | 'generation-failure'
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
  | 'PALETTE_INVALID_OVERRIDE'
  | 'PALETTE_GENERATION_FAILED'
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
  context: { stage: PaletteFailureStage; engineVersion?: 1 | 2; category?: PaletteFailureCategory } ,
): PaletteFailureDiagnostic {
  if (error instanceof PaletteEngineError) return error.diagnostic
  return {
    schemaVersion: 1,
    code: context.category === 'export-failure' ? 'PALETTE_EXPORT_FAILED' : 'PALETTE_GENERATION_FAILED',
    category: context.category ?? 'generation-failure',
    message: context.category === 'export-failure'
      ? 'The palette could not be exported. Check that the palette contains valid token values.'
      : 'Palette generation could not be completed. Review the configuration and try again.',
    stage: context.stage,
    ...(context.engineVersion ? { engineVersion: context.engineVersion } : {}),
    recoverable: true,
    suggestedAction: 'Review the highlighted configuration and retry. If the issue continues, contact support with the diagnostic code.',
  }
}

export function configFailureDiagnostic(errors: readonly string[], engineVersion?: 1 | 2): PaletteFailureDiagnostic {
  const joined = errors.join('; ')
  const unsupportedVersion = /engineVersion|colorEngineVersion/.test(joined)
  const unsupportedConfiguration = /harmonyMode|neutralTint|schemaVersion|unknown config field/.test(joined)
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
  return {
    schemaVersion: 1,
    code,
    category,
    message: `Invalid design system config: ${joined}`,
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
