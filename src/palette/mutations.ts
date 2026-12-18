import { normalizeColor, safeColor } from '../color/color-space'
import type {
  ColorRole,
  ColorSelection,
  GeneratedPalette,
  PaletteConfig,
  ScaleRole,
  SemanticName,
  Shade,
  TrackRole,
} from '../core/types'
import { SEMANTIC_NAMES, SHADES } from '../core/types'
import { generatePalette } from './generate'
import { deriveBases } from './harmony'
import { deriveNeutral } from './neutral'

export function overrideKeyFor(selection: ColorSelection): string {
  if (selection.role.startsWith('semantic.')) return `${selection.role}.base`
  return selection.shade ? `${selection.role}.${selection.shade}` : `${selection.role}.base`
}

export function colorForSelection(palette: GeneratedPalette, selection: ColorSelection): string | null {
  if (selection.role.startsWith('semantic.')) {
    const name = selection.role.slice('semantic.'.length) as SemanticName
    return palette.semantic[name] ?? null
  }
  return selection.shade ? palette[selection.role as ScaleRole][selection.shade] : null
}

export function setOverride(config: PaletteConfig, key: string, color: string): PaletteConfig {
  const trimmed = color.trim()
  if (!/^#[\da-f]{6}$/i.test(trimmed) && !normalizeColor(trimmed)) return config
  const normalized = safeColor(trimmed)
  if (!normalized) return config
  return { ...config, overrides: { ...config.overrides, [key]: normalized } }
}

export function resetOverride(config: PaletteConfig, key: string): PaletteConfig {
  if (!(key in config.overrides)) return config
  const overrides = { ...config.overrides }
  delete overrides[key]
  return { ...config, overrides }
}

export function isEdited(config: PaletteConfig, key: string): boolean {
  return key in config.overrides
}

export function isRoleEdited(config: PaletteConfig, role: ColorRole | TrackRole): boolean {
  const prefix = role === 'semantic' ? 'semantic.' : `${role}.`
  return Object.keys(config.overrides).some((key) => key.startsWith(prefix))
}

export function setRoleBase(config: PaletteConfig, role: ColorRole, color: string): PaletteConfig {
  const normalized = safeColor(color)
  if (!/^#[\da-f]{6}$/i.test(color)) return config

  if (role === 'primary' || role === 'secondary' || role === 'accent') {
    const overrides = { ...config.overrides }
    delete overrides[`${role}.base`]
    return { ...config, baseColors: { ...config.baseColors, [role]: normalized }, overrides }
  }

  return setOverride(config, `${role}.base`, normalized)
}

export function keysForRole(role: ColorRole | TrackRole): string[] {
  if (role === 'semantic') {
    return SEMANTIC_NAMES.map((name) => `semantic.${name}.base`)
  }
  if (role.startsWith('semantic.')) return [`${role}.base`]
  return [`${role}.base`, ...SHADES.map((shade) => `${role}.${shade}`)]
}

export function toggleRoleLock(config: PaletteConfig, role: ColorRole | TrackRole): PaletteConfig {
  const isLocked = config.locks.includes(role)
  const locks = isLocked ? config.locks.filter((item) => item !== role) : [...config.locks, role]
  return { ...config, locks }
}

export function isRoleLocked(config: PaletteConfig, role: ColorRole | TrackRole): boolean {
  if (config.locks.includes(role)) return true
  return role.startsWith('semantic.') && config.locks.includes('semantic')
}

function basesFor(config: PaletteConfig, seed: number): Record<ScaleRole, string> {
  const bases = deriveBases(config, seed)
  return { ...bases, neutral: deriveNeutral(safeColor(config.baseColors.primary), config.neutralTint, seed) }
}

export function regenerateUnlocked(config: PaletteConfig, seed: number): PaletteConfig {
  const current = generatePalette(config)
  const next = generatePalette(config, seed)
  const currentBases = basesFor(config, 0)
  const nextBases = basesFor(config, seed)
  const overrides = { ...config.overrides }
  const roles: TrackRole[] = ['primary', 'secondary', 'accent', 'neutral', 'semantic']

  for (const role of roles) {
    const locked = isRoleLocked(config, role)
    const source = locked ? current : next
    const bases = locked ? currentBases : nextBases

    for (const key of keysForRole(role)) {
      const parsed = key.split('.')
      const roleName = parsed[0] === 'semantic' ? (`semantic.${parsed[1]}` as ColorRole) : (parsed[0] as ColorRole)
      const shade =
        parsed.length === 2 && parsed[0] !== 'semantic' && parsed[1] !== 'base'
          ? (Number(parsed[1]) as Shade)
          : undefined
      const isScaleBase = !roleName.startsWith('semantic.') && shade === undefined
      const value = isScaleBase
        ? bases[roleName as ScaleRole]
        : colorForSelection(source, { role: roleName, shade })

      if (!value) continue
      if (locked && key in overrides) continue
      overrides[key] = value
    }
  }

  return { ...config, overrides }
}
