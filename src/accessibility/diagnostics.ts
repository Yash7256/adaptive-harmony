import { converter, formatHex, parse } from 'culori'
import { convertColorSpace, deltaEOkLab, parseColor } from '../color/color-space'
import { contrastValue } from './contrast'
import type { PaletteMode, SemanticName } from '../core/types'

export type ContrastRequirement = 'aa-normal-text' | 'aa-large-text' | 'aaa-normal-text' | 'aaa-large-text' | 'non-text' | 'inactive-component'
export type DiagnosticStatus = 'pass' | 'warning' | 'fail' | 'invalid' | 'not-applicable'
export type ContrastDiagnosticStatus = DiagnosticStatus | 'estimated'
export type ContrastVerificationState = 'verified' | 'estimated' | 'not-evaluated'
export type ContrastCalculationColorSpace = 'srgb' | 'srgb-approximation' | null

export interface ContrastPairInput {
  id: string
  theme: PaletteMode
  foregroundToken: string | null
  foregroundLiteral?: string
  foreground: string | null | undefined
  backgroundToken: string | null
  backgroundLiteral?: string
  background: string | null | undefined
  requirement: ContrastRequirement
}

export interface ContrastDiagnostic {
  id: string
  theme: PaletteMode
  foregroundToken: string | null
  foregroundLiteral?: string
  foreground: string | null
  backgroundToken: string | null
  backgroundLiteral?: string
  background: string | null
  requirement: ContrastRequirement
  mode: 'wcag'
  value: number | null
  threshold: number | null
  /** P3 pairs receive an estimated status and never a pass/fail classification. */
  status: ContrastDiagnosticStatus
  verificationState: ContrastVerificationState
  calculationColorSpace: ContrastCalculationColorSpace
  explanation: string
}

const CONTRAST_THRESHOLDS: Record<Exclude<ContrastRequirement, 'inactive-component'>, number> = {
  'aa-normal-text': 4.5,
  'aa-large-text': 3,
  'aaa-normal-text': 7,
  'aaa-large-text': 4.5,
  'non-text': 3,
}

/** Evaluates explicit foreground/background pairs without changing palette values. */
export function diagnoseContrastPairs(pairs: readonly ContrastPairInput[]): ContrastDiagnostic[] {
  return pairs.map((pair) => {
    const threshold = pair.requirement === 'inactive-component' ? null : CONTRAST_THRESHOLDS[pair.requirement]
    const foreground = pair.foreground && parseColor(pair.foreground) ? pair.foreground : null
    const background = pair.background && parseColor(pair.background) ? pair.background : null
    const mode = 'wcag' as const
    const p3Input = [foreground, background].some((color) => color !== null && parse(color)?.mode === 'p3')
    const approximationApplied = Boolean(foreground && background && p3Input)
    const verificationState = !foreground || !background ? 'not-evaluated' as const : p3Input ? 'estimated' as const : 'verified' as const
    const calculationColorSpace = verificationState === 'not-evaluated'
      ? null
      : p3Input ? 'srgb-approximation' as const : 'srgb' as const
    const explain = (message: string) => approximationApplied
      ? `${message} Display P3 input was approximated in sRGB; this is not an exact P3 contrast result.`
      : message
    if (!foreground || !background) {
      return {
        ...pair,
        foreground,
        background,
        mode,
        value: null,
        threshold,
        status: 'invalid',
        verificationState,
        calculationColorSpace,
        explanation: explain(!foreground && !background
          ? 'Foreground and background colors are missing or invalid.'
          : !foreground
            ? 'Foreground color is missing or invalid.'
            : 'Background color is missing or invalid.'),
      }
    }
    const value = contrastValue(foreground, background, mode)
    if (threshold === null) {
      return { ...pair, foreground, background, mode, value, threshold, status: 'not-applicable', verificationState, calculationColorSpace, explanation: explain('Inactive controls are exempt from WCAG contrast minimums; the rendered pair is measured for reference.') }
    }
    return {
      ...pair,
      foreground,
      background,
      mode,
      value,
      threshold,
      status: p3Input ? 'estimated' : value >= threshold ? 'pass' : 'fail',
      verificationState,
      calculationColorSpace,
      explanation: explain(p3Input
        ? 'Threshold status is not verified for Display P3.'
        : value >= threshold
          ? `Contrast meets the ${pair.requirement} threshold.`
          : `Contrast is below the ${pair.requirement} threshold.`),
    }
  })
}

export interface SemanticDistinctionDiagnostic {
  theme: PaletteMode | null
  first: SemanticName
  second: SemanticName
  firstColor: string | null
  secondColor: string | null
  deltaE: number | null
  warningThreshold: number
  status: DiagnosticStatus
  explanation: string
}

const SEMANTICS: readonly SemanticName[] = ['success', 'warning', 'error', 'info']
// These OKLab distances are product heuristics for visual distinction, not accessibility or WCAG criteria.
const SEMANTIC_WARNING_THRESHOLD = 0.09
const SEMANTIC_LOW_SEPARATION_THRESHOLD = 0.045

/** Shared classification used by the semantic diagnostics and its boundary tests. */
export function classifySemanticDeltaE(deltaE: number): DiagnosticStatus {
  if (!Number.isFinite(deltaE)) return 'invalid'
  if (deltaE < SEMANTIC_LOW_SEPARATION_THRESHOLD) return 'fail'
  if (deltaE < SEMANTIC_WARNING_THRESHOLD) return 'warning'
  return 'pass'
}

/** Pairwise OKLab semantic distinction heuristic. It is not an accessibility conformance test. */
export function diagnoseSemanticDistinction(
  colors: Partial<Record<SemanticName, string | null | undefined>>,
  theme?: PaletteMode,
): SemanticDistinctionDiagnostic[] {
  const results: SemanticDistinctionDiagnostic[] = []
  for (let left = 0; left < SEMANTICS.length; left += 1) {
    for (let right = left + 1; right < SEMANTICS.length; right += 1) {
      const first = SEMANTICS[left]
      const second = SEMANTICS[right]
      const firstValue = colors[first]
      const secondValue = colors[second]
      const firstColor = firstValue && parseColor(firstValue) ? firstValue : null
      const secondColor = secondValue && parseColor(secondValue) ? secondValue : null
      if (!firstColor || !secondColor) {
        results.push({ theme: theme ?? null, first, second, firstColor, secondColor, deltaE: null, warningThreshold: SEMANTIC_WARNING_THRESHOLD, status: 'invalid', explanation: 'One or both semantic colors are missing or invalid.' })
        continue
      }
      const deltaE = deltaEOkLab(firstColor, secondColor)
      const status = classifySemanticDeltaE(deltaE)
      results.push({
        theme: theme ?? null, first, second, firstColor, secondColor, deltaE,
        warningThreshold: SEMANTIC_WARNING_THRESHOLD,
        status,
        explanation: status === 'pass'
          ? 'The colors exceed the heuristic OKLab separation threshold.'
          : status === 'warning'
            ? 'The colors are close under the heuristic OKLab separation threshold.'
            : 'The colors have very low OKLab separation; use a non-color cue as well.',
      })
    }
  }
  return results
}

export type ColorVisionDeficiency = 'protanopia' | 'deuteranopia' | 'tritanopia'

// Machado, Oliveira & Fernandes (2009), severity 1.0 matrices. Applied to
// linear-light sRGB as specified by the model; output is clipped to sRGB.
const MACHADO_MATRICES: Record<ColorVisionDeficiency, readonly (readonly number[])[]> = {
  protanopia: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
  deuteranopia: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.011820, 0.042940, 0.968881]],
  tritanopia: [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.303900]],
}

const toRgb = converter('rgb')

function toLinear(channel: number): number {
  const clamped = Math.min(1, Math.max(0, channel))
  return clamped <= 0.04045 ? clamped / 12.92 : ((clamped + 0.055) / 1.055) ** 2.4
}

function toSrgb(channel: number): number {
  const clamped = Math.min(1, Math.max(0, channel))
  return clamped <= 0.0031308 ? clamped * 12.92 : 1.055 * clamped ** (1 / 2.4) - 0.055
}

/** Returns a new simulated sRGB hex color; the source value is never mutated. */
export function simulateColorVision(color: string, deficiency: ColorVisionDeficiency): string {
  const parsed = parse(color)
  if (!parsed) throw new TypeError(`Invalid color for color-vision simulation: ${color}`)
  const source = parsed.mode === 'p3' ? 'display-p3' : parsed.mode === 'oklch' ? 'oklch' : 'srgb'
  const srgbColor = convertColorSpace(color, source, 'srgb')
  const rgb = srgbColor ? toRgb(srgbColor) : undefined
  if (!rgb) throw new TypeError(`Unsupported color for sRGB simulation: ${color}`)
  const linear = [toLinear(rgb.r ?? 0), toLinear(rgb.g ?? 0), toLinear(rgb.b ?? 0)]
  const matrix = MACHADO_MATRICES[deficiency]
  const output = matrix.map((row) => toSrgb(row.reduce((sum, coefficient, index) => sum + coefficient * linear[index], 0)))
  return formatHex({ mode: 'rgb', r: output[0], g: output[1], b: output[2] })
}

export interface ColorVisionPairInput {
  theme: PaletteMode
  firstToken: string
  firstColor: string
  secondToken: string
  secondColor: string
}

export interface ColorVisionDiagnostic {
  theme: PaletteMode
  deficiency: ColorVisionDeficiency
  firstToken: string
  secondToken: string
  firstOriginal: string | null
  secondOriginal: string | null
  firstSimulated: string | null
  secondSimulated: string | null
  deltaE: number | null
  warningThreshold: number
  status: DiagnosticStatus
  explanation: string
}

/** Simulates selected meaningful token pairs, keeping originals alongside results. */
export function diagnoseColorVisionPairs(
  pairs: readonly ColorVisionPairInput[],
  deficiency: ColorVisionDeficiency,
  warningThreshold = 0.09,
): ColorVisionDiagnostic[] {
  return pairs.map((pair) => {
    const firstOriginal = parseColor(pair.firstColor) ? pair.firstColor : null
    const secondOriginal = parseColor(pair.secondColor) ? pair.secondColor : null
    if (!firstOriginal || !secondOriginal) {
      return {
        theme: pair.theme,
        deficiency,
        firstToken: pair.firstToken,
        secondToken: pair.secondToken,
        firstOriginal,
        secondOriginal,
        firstSimulated: null,
        secondSimulated: null,
        deltaE: null,
        warningThreshold,
        status: 'invalid',
        explanation: 'One or both colors are invalid and could not be simulated.',
      }
    }
    const firstSimulated = simulateColorVision(firstOriginal, deficiency)
    const secondSimulated = simulateColorVision(secondOriginal, deficiency)
    const deltaE = deltaEOkLab(firstSimulated, secondSimulated)
    const status = deltaE < warningThreshold / 2 ? 'fail' : deltaE < warningThreshold ? 'warning' : 'pass'
    return {
      theme: pair.theme,
      deficiency,
      firstToken: pair.firstToken,
      secondToken: pair.secondToken,
      firstOriginal,
      secondOriginal,
      firstSimulated,
      secondSimulated,
      deltaE,
      warningThreshold,
      status,
      explanation: status === 'pass'
        ? 'The pair exceeds the heuristic post-simulation OKLab separation threshold.'
        : 'The pair may be difficult to distinguish after simulation; use a non-color cue as well.',
    }
  })
}
