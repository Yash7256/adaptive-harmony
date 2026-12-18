import { isRecord } from '../core/record'
import type { PaletteConfig } from '../core/types'
import { normalizeConstraints } from './constraints'
import { normalizeGenerationContext } from './context'
import { EVALUATION_DIMENSIONS, SUPPORTED_SCORING_VERSIONS, validateWeights } from './scoring'
import { MAX_CANDIDATE_COUNT, MIN_CANDIDATE_COUNT } from './types'
import type { GenerationMetadata } from './types'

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

export function stableFingerprint(value: unknown): string {
  const serialized = stableStringify(value)
  return `${hash32(serialized).toString(16).padStart(8, '0')}${hash32(serialized, 0x9e3779b9).toString(16).padStart(8, '0')}`
}

export function fingerprintConfig(config: PaletteConfig): string {
  return stableFingerprint(config)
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
