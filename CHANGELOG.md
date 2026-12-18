# Changelog

## 3.0.0

Breaking release: the engine now has a single canonical implementation. The former v2 algorithm is the only generation path, and former v2 palettes are unchanged (verified byte-for-byte against the production-assurance golden tokens and the 360-hue strip).

### Renamed

- The package is now **Adaptive Harmony**, published as `@dr/adaptive-harmony` (previously `@dr/color-engine`, renamed before first publish — no functional changes; update import specifiers accordingly). DTCG export descriptions now read "Adaptive Harmony palette"; the `com.craftroom.oklch` extension key is unchanged.

### Removed

- V1 generation engine (`generatePaletteV1`, `deriveBasesV1`, `fromOklchValuesV1`, `toOklchValuesV1`, `formatColorValueV1`), its 50-snapshot golden fixture and parity test, and the frozen v1 reference document / phase checklist.
- Engine-version selection: `resolveEngineVersion`, `usesV2`, the `EngineVersion` type, `PaletteConfig.engineVersion`, and interpretation/stamping of `extensions.colorEngineVersion`. There is no version dispatch and no compatibility fallback; a config without a version field now generates with the canonical engine.
- Version-suffixed and duplicate exports (renamed canonical names in parentheses): `generatePaletteV2` (`generatePalette`), `deriveBasesV2` (`deriveBases`), `generateSemanticV2` (`generateSemantic`), `deriveNeutralV2` (`deriveNeutral`), `validateV2ThemeOverrides` (`validateThemeOverrides`).
- Duplicate aliases: `generateDarkPalette` (use `generatePalette(config, seed, 'dark')`), `contrastRatio` (use `contrastValue`), `fromOklchValues`/`toOklchValues` (use `hexFromOklch`/`oklchInfo`), and the barrel export of `clamp`.
- Legacy config roles in validation: override keys and locks for bare `success`/`warning`/`error`/`info`/`text`/`border` roles are now rejected. Engine-supported paths (`{role}.base`, `{role}.{shade}`, `semantic.<name>.base`, `background.base`, `surface.base`) are unchanged.
- `PALETTE_UNSUPPORTED_ENGINE_VERSION` diagnostic code and the `version-failure` category; unknown config fields (including a stray `engineVersion`) now report `PALETTE_UNSUPPORTED_CONFIGURATION`.

### Changed

- Repository restructured into layered modules: `core/`, `color/`, `accessibility/`, `palette/`, `generation/`, `validation/`, `export/`, with tests co-located per layer. See `docs/ARCHITECTURE.md`.
- The 1,269-line intelligence module split into `generation/context.ts`, `constraints.ts`, `scoring.ts`, `candidates.ts`, and `metadata.ts` with identical scoring, ranking, selection, materialization, and reproduction behavior.
- `extensions.themeOverrides` is now always strictly validated when present (previously only for explicitly v2-selected configs).
- `ColorVisionDiagnostic.firstOriginal`/`secondOriginal` are correctly typed `string | null`.
- Added a strict `tsconfig.json` and `npm run typecheck` (`strict`, `noUnusedLocals`, `noUnusedParameters`); added `@types/node` as a dev dependency for typechecking Node-facing tests/benchmarks.
- `generateIntelligentPalette` no longer stamps version-selection fields on `finalConfig`; generation metadata now comes solely from the separate `GenerationMetadata` record.

### Migration

- Persisted configs: remove any top-level `engineVersion` field before calling `validateConfig`/`parseConfig` (it is now an unknown field). `extensions.colorEngineVersion`, if present, is opaque pass-through data and may be dropped at leisure.
- Projects still on the former v1 output must opt into the canonical engine explicitly in product code; there is no automatic upgrade path in this package.
- Historical `GenerationMetadata` fingerprints were computed over configs that may have contained `engineVersion`; regenerate metadata for configs whose shape changed. Scoring-versioned reproduction within this release is unchanged.
- Refresh package consumers to the renamed exports listed above; there are no deprecated aliases.

## 2.0.0

### Added

- `engineVersion` support with automatic v1/v2 dispatch. Legacy configs without the field remain v1.
- Frozen v1 implementation, 50 v1 golden snapshots, and a v1 documentation reference.
- Gamut-aware v2 chroma using OKLCH lightness/hue preservation and sRGB/P3 helpers.
- Achromatic hue fallback and exact primary-anchor placement.
- `wcagRatio()`, `apca()`, and `solveLightness()` contrast helpers.
- WCAG scale targets for `500`, `600`, and the `50`/`950` text pair, with automatic chroma reduction for vivid hues.
- Strict lightness monotonicity and automatic text colors for every scale step.
- Harmony role-separation checks, semantic hue nudging, and protan/deutan verification.
- Neutral chroma floor of `0.012–0.02`.
- Dark-mode lightness map, `L ≈ 0.18` background, reduced chroma, and elevated surfaces.
- CSS, Tailwind v4, DTCG, and Figma exporters with HEX/P3/OKLCH fallbacks.
- 360-hue v2 golden strip and fast-check property suite.
- Builder upgrade flow with a before/after token diff.
- Inspector WCAG/APCA toggle.

### Changed

- Monolithic `src/index.ts` split into focused modules; `index.ts` is now public API only.
- New palettes default to `engineVersion: 2`.
- Engine version is persisted through backend-supported `extensions.colorEngineVersion` without changing the strict config schema.

### Compatibility

- Existing saved projects keep rendering with v1 until the user explicitly upgrades.
- Backend payloads remain config-only; computed colors are never sent to the backend.
