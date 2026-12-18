import { assertOnlyKeys, isRecord } from '../core/record'

export interface GenerationConstraints {
  /** Optional hard minimum WCAG contrast ratio across evaluated foreground/background pairs. */
  minimumTextContrast?: number
  /** Optional hard minimum OKLab delta E across all semantic pairs. */
  minimumSemanticSeparation?: number
}

export function normalizeConstraints(value: unknown): GenerationConstraints {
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
