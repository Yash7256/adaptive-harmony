import type { EngineVersion, GeneratedPalette, PaletteConfig, PaletteMode } from './types'
import { generatePaletteV1 } from './v1'
import { generatePaletteV2 } from './v2'

export function resolveEngineVersion(config: PaletteConfig): EngineVersion {
  if (config.engineVersion !== undefined && config.engineVersion !== 1 && config.engineVersion !== 2) {
    throw new Error('engineVersion must be 1 or 2')
  }
  const fromExtensions = config.extensions?.colorEngineVersion
  if (fromExtensions !== undefined && fromExtensions !== 1 && fromExtensions !== 2) {
    throw new Error('extensions.colorEngineVersion must be 1 or 2')
  }
  const extVersion = fromExtensions === 1 || fromExtensions === 2 ? fromExtensions : undefined
  if (config.engineVersion !== undefined && extVersion !== undefined && config.engineVersion !== extVersion) {
    throw new Error('engineVersion conflicts with extensions.colorEngineVersion')
  }
  return config.engineVersion ?? extVersion ?? 1
}

export function generatePalette(
  config: PaletteConfig,
  seed = 0,
  mode: PaletteMode = 'light',
): GeneratedPalette {
  return resolveEngineVersion(config) === 2
    ? generatePaletteV2(config, seed, mode)
    : generatePaletteV1(config, seed)
}
