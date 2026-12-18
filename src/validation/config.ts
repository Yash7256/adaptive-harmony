import { isRecord } from '../core/record'
import type { HarmonyMode, NeutralTint, PaletteConfig } from '../core/types'
import { configFailureDiagnostic, PaletteEngineError } from './failures'

export const MAX_CONFIG_BYTES = 20_480
const MAX_OVERRIDES = 256
const MAX_JSON_DEPTH = 12
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype'])
const HEX_PATTERN = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i
const HARMONY_MODES: HarmonyMode[] = [
  'complementary',
  'analogous',
  'triadic',
  'split-complementary',
  'tetradic',
  'monochrome',
]
const NEUTRAL_TINTS: NeutralTint[] = ['warm', 'cool', 'neutral']
const SCALE_ROLES = ['primary', 'secondary', 'accent', 'neutral']
const SEMANTIC_NAMES = ['success', 'warning', 'error', 'info']
const SHADES = ['50', '100', '200', '300', '400', '500', '600', '700', '800', '900', '950']
const OVERRIDE_KEY_PATTERN = new RegExp(
  `^(?:(?:${SCALE_ROLES.join('|')})\\.(?:base|${SHADES.join('|')})|semantic\\.(?:${SEMANTIC_NAMES.join('|')})\\.base|(?:background|surface)\\.base)$`,
)
const LOCK_ROLES = new Set([
  ...SCALE_ROLES,
  'semantic',
  ...SEMANTIC_NAMES.map((name) => `semantic.${name}`),
])

export type ConfigValidationResult =
  | { valid: true; config: PaletteConfig; errors: [] }
  | { valid: false; errors: string[] }

/** Validates the materialized theme override extension without discarding bad entries. */
export function validateThemeOverrides(value: unknown): string[] {
  if (value === undefined) return []
  const errors: string[] = []
  if (!isRecord(value)) return ['extensions.themeOverrides must be an object containing light and/or dark objects']
  for (const theme of Object.keys(value)) {
    if (theme !== 'light' && theme !== 'dark') {
      errors.push(`extensions.themeOverrides has unsupported theme: ${theme}`)
      continue
    }
    const tokens = value[theme]
    if (!isRecord(tokens)) {
      errors.push(`extensions.themeOverrides.${theme} must be an object`)
      continue
    }
    for (const [path, color] of Object.entries(tokens)) {
      if (!OVERRIDE_KEY_PATTERN.test(path)) {
        errors.push(`theme override ${theme}.${path} has an unsupported token path`)
        continue
      }
      if (!isHex(color)) errors.push(`theme override ${theme}.${path} must be a hex color`)
    }
  }
  return errors
}

function isSafeJson(value: unknown, depth = 0): boolean {
  if (depth > MAX_JSON_DEPTH) return false
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true
  if (typeof value === 'number') return Number.isFinite(value)
  if (Array.isArray(value)) return value.every((item) => isSafeJson(item, depth + 1))
  if (!isRecord(value)) return false
  return Object.entries(value).every(([key, item]) => !UNSAFE_KEYS.has(key) && isSafeJson(item, depth + 1))
}

function normalizeHex(value: string): string {
  const trimmed = value.trim().toLowerCase()
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(trimmed)
  if (!short) return trimmed
  return `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`
}

function isHex(value: unknown): value is string {
  return typeof value === 'string' && HEX_PATTERN.test(value.trim())
}

/** Shared frontend/backend validator for persisted palette config. */
export function validateConfig(value: unknown): ConfigValidationResult {
  const errors: string[] = []
  if (!isRecord(value)) return { valid: false, errors: ['config must be an object'] }
  if (!isSafeJson(value)) return { valid: false, errors: ['config contains unsafe or deeply nested JSON'] }

  let serialized: string
  try {
    serialized = JSON.stringify(value)
  } catch {
    return { valid: false, errors: ['config must be JSON serializable'] }
  }
  if (new TextEncoder().encode(serialized).length > MAX_CONFIG_BYTES) {
    errors.push(`config must be at most ${MAX_CONFIG_BYTES} bytes`)
  }

  const allowedKeys = new Set([
    'schemaVersion',
    'baseColors',
    'harmonyMode',
    'overrides',
    'locks',
    'themeModes',
    'neutralTint',
    'extensions',
  ])
  for (const key of Object.keys(value)) {
    if (!allowedKeys.has(key)) errors.push(`unknown config field: ${key}`)
  }
  if (value['schemaVersion'] !== 1) errors.push('schemaVersion must be 1')

  const baseColors = value['baseColors']
  if (!isRecord(baseColors)) {
    errors.push('baseColors must be an object')
  } else {
    for (const key of Object.keys(baseColors)) {
      if (!['primary', 'secondary', 'accent'].includes(key)) errors.push(`unknown baseColors field: ${key}`)
    }
    if (!isHex(baseColors['primary'])) errors.push('baseColors.primary must be a hex color')
    if (baseColors['secondary'] !== null && !isHex(baseColors['secondary'])) {
      errors.push('baseColors.secondary must be null or a hex color')
    }
    if (baseColors['accent'] !== null && !isHex(baseColors['accent'])) {
      errors.push('baseColors.accent must be null or a hex color')
    }
  }

  if (typeof value['harmonyMode'] !== 'string' || !HARMONY_MODES.includes(value['harmonyMode'] as HarmonyMode)) {
    errors.push(`harmonyMode must be one of ${HARMONY_MODES.join(', ')}`)
  }

  const overrides = value['overrides']
  if (!isRecord(overrides)) {
    errors.push('overrides must be an object')
  } else {
    const entries = Object.entries(overrides)
    if (entries.length > MAX_OVERRIDES) errors.push(`overrides must have at most ${MAX_OVERRIDES} entries`)
    for (const [key, color] of entries) {
      if (!OVERRIDE_KEY_PATTERN.test(key)) errors.push(`invalid override key: ${key}`)
      if (!isHex(color)) errors.push(`override ${key} must be a hex color`)
    }
  }

  const locks = value['locks']
  if (!Array.isArray(locks)) {
    errors.push('locks must be an array')
  } else {
    if (new Set(locks).size !== locks.length) errors.push('locks must not contain duplicates')
    for (const lock of locks) {
      if (typeof lock !== 'string' || !LOCK_ROLES.has(lock)) errors.push(`unknown locked role: ${String(lock)}`)
    }
  }

  const themeModes = value['themeModes']
  if (!isRecord(themeModes)) {
    errors.push('themeModes must be an object')
  } else {
    for (const key of Object.keys(themeModes)) {
      if (!['light', 'dark'].includes(key)) errors.push(`unknown themeModes field: ${key}`)
    }
    if (typeof themeModes['light'] !== 'boolean' || typeof themeModes['dark'] !== 'boolean') {
      errors.push('themeModes.light and themeModes.dark must be booleans')
    } else if (!themeModes['light'] && !themeModes['dark']) {
      errors.push('at least one theme mode must be enabled')
    }
  }

  if (typeof value['neutralTint'] !== 'string' || !NEUTRAL_TINTS.includes(value['neutralTint'] as NeutralTint)) {
    errors.push(`neutralTint must be one of ${NEUTRAL_TINTS.join(', ')}`)
  }
  if (value['extensions'] !== undefined && !isRecord(value['extensions'])) {
    errors.push('extensions must be an object when present')
  }
  const extensions = isRecord(value['extensions']) ? value['extensions'] : undefined
  errors.push(...validateThemeOverrides(extensions?.['themeOverrides']))
  if (errors.length > 0) return { valid: false, errors }

  const base = baseColors as Record<string, string | null>
  const modes = themeModes as Record<string, boolean>
  return {
    valid: true,
    errors: [],
    config: {
      schemaVersion: 1,
      baseColors: {
        primary: normalizeHex(base['primary']!),
        secondary: base['secondary'] ? normalizeHex(base['secondary']) : null,
        accent: base['accent'] ? normalizeHex(base['accent']) : null,
      },
      harmonyMode: value['harmonyMode'] as HarmonyMode,
      overrides: Object.fromEntries(
        Object.entries(overrides as Record<string, string>).map(([key, color]) => [key, normalizeHex(color)]),
      ),
      locks: [...(locks as string[])],
      themeModes: { light: modes['light']!, dark: modes['dark']! },
      neutralTint: value['neutralTint'] as NeutralTint,
      ...(isRecord(value['extensions']) ? { extensions: structuredClone(value['extensions']) } : {}),
    },
  }
}

export function parseConfig(value: unknown): PaletteConfig {
  const result = validateConfig(value)
  if (!result.valid) {
    throw new PaletteEngineError(configFailureDiagnostic(result.errors))
  }
  return result.config
}
