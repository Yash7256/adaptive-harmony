export const SHADES = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950] as const
export const SCALE_ROLES = ['primary', 'secondary', 'accent', 'neutral'] as const
export const SEMANTIC_NAMES = ['success', 'warning', 'error', 'info'] as const

export type Shade = (typeof SHADES)[number]
export type ScaleRole = (typeof SCALE_ROLES)[number]
export type SemanticName = (typeof SEMANTIC_NAMES)[number]
export type SemanticRole = `semantic.${SemanticName}`
export type ColorRole = ScaleRole | SemanticRole
export type TrackRole = ScaleRole | 'semantic'
export type HarmonyMode =
  | 'analogous'
  | 'complementary'
  | 'triadic'
  | 'split-complementary'
  | 'tetradic'
  | 'monochrome'
export type Visibility = 'private' | 'public' | 'unlisted'
export type NeutralTint = 'warm' | 'cool' | 'neutral'
export type ColorFormat = 'hex' | 'rgb' | 'hsl' | 'oklch'
export type EngineVersion = 1 | 2
export type PaletteMode = 'light' | 'dark'
export type ContrastMode = 'wcag' | 'apca'
export type EngineExportFormat = 'css' | 'tailwind-v4' | 'dtcg' | 'figma'

export interface HsvValues {
  h: number
  s: number
  v: number
}

export interface PaletteConfig {
  schemaVersion: 1
  /** Absent resolves to legacy v1; new palettes should explicitly store v2. */
  engineVersion?: EngineVersion
  baseColors: { primary: string; secondary: string | null; accent: string | null }
  harmonyMode: HarmonyMode
  overrides: Record<string, string>
  locks: string[]
  themeModes: { light: boolean; dark: boolean }
  neutralTint: NeutralTint
  /** Backend-supported extension point; carries colorEngineVersion for persistence. */
  extensions?: Record<string, unknown>
}

export type Scale = Record<Shade, string>

export interface GeneratedPalette {
  engineVersion: EngineVersion
  primary: Scale
  secondary: Scale
  accent: Scale
  neutral: Scale
  semantic: Record<SemanticName, string>
  textOn: Record<ScaleRole, Record<Shade, string>>
  /** Display P3 values keyed by CSS token name; absent for the legacy v1 engine. */
  wideGamut?: Record<string, string>
  meta: PaletteMeta
}

export interface PaletteMeta {
  engineVersion: EngineVersion
  mode: PaletteMode
  contrastMode: ContrastMode
  seed: number
  background: string
  surface: string
}

export interface ColorSelection {
  role: ColorRole
  shade?: Shade
}

export interface ContrastCheck {
  label: string
  foreground: string
  background: string
  /** WCAG ratio, or absolute APCA Lc when mode is 'apca'. */
  ratio: number
  mode: ContrastMode
  passesAA: boolean
}

export interface ContrastSuggestion {
  color: string
  ratio: number
  label: string
  overrideKey: string
}
