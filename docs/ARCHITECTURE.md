# Architecture

Adaptive Harmony (`@dr/adaptive-harmony`) converts a serializable `PaletteConfig` into a complete, deterministic palette and provides the surrounding accessibility, candidate-generation, and export tooling. There is one generation engine; generated artifacts carry `engineVersion: 2` as an artifact-format identifier.

## Layers

Dependencies point in one direction. A layer may import from layers below it, never the reverse, and `src/index.ts` is the only controlled public entry point.

```
index.ts            controlled public API (barrel)
  └─ generation/    candidate generation, selection, scoring, metadata
       └─ palette/  role derivation, scales, canonical generation, mutations
            └─ accessibility/  contrast + diagnostics
                 └─ color/     math, gamut fitting, color-space conversion, formatting
                      └─ core/ types, constants, record guards, seed resolution
validation/         config validation + failure diagnostics (leaf-side)
export/             token generation + format exporters
```

Concrete dependency edges:

- `core/` depends on nothing.
- `color/gamut.ts` depends on `color/math.ts`; `color/color-space.ts` depends on both. `color/format.ts` depends on color-space + math.
- `accessibility/contrast.ts` depends on color; `accessibility/diagnostics.ts` depends on color + contrast.
- `palette/*` depends on color, accessibility (contrast), core, and validation (`validateThemeOverrides`, failure diagnostics). `palette/generate.ts` is the canonical palette assembly; `palette/mutations.ts` and `palette/random.ts` build on it.
- `generation/*` depends on palette, accessibility diagnostics, color, core, and validation. Within generation: `constraints.ts` is a leaf; `scoring.ts` depends on types + constraints; `context.ts` depends on scoring (weight normalization) and types; `metadata.ts` depends on context, constraints, scoring, and types; `candidates.ts` depends on all of the above. Shared generation types live in `generation/types.ts`, which depends only on core/accessibility/validation types and `constraints.ts` types, keeping the graph acyclic.
- `validation/failures.ts` is a leaf. `validation/config.ts` depends on core + failures.
- `export/*` depends on core types, color-space helpers, and validation/failures.

There are no circular dependencies; this is verified by inspecting the import graph (every module's relative imports resolve strictly "downward" or sideways within `export/`).

## Module map

| Module | Owns |
| --- | --- |
| `core/types.ts` | `PaletteConfig`, `GeneratedPalette`, shades/roles, harmony modes, export formats |
| `core/record.ts` | `isRecord` / `hasOwn` / `assertOnlyKeys` shared guards |
| `core/seed.ts` | Crypto-first unsigned seed resolution |
| `color/math.ts` | `clamp`, hue normalization and shortest-difference math |
| `color/gamut.ts` | sRGB/P3 max-chroma search, `fitChroma`, independent gamut checks |
| `color/color-space.ts` | Parsing/normalization, OKLCH reads/writes, `convertColorSpace`, OKLab ΔE, P3 formatting |
| `color/format.ts` | HEX/RGB/HSL/OKLCH/HSV value formatting and parsing |
| `accessibility/contrast.ts` | WCAG ratio, APCA, lightness solving, text-color choice, suggested fixes |
| `accessibility/diagnostics.ts` | Contrast-pair diagnostics (verified vs estimated), semantic distinction, Machado color-vision simulation |
| `palette/harmony.ts` | `HARMONY_SHIFTS`, seeded role-base derivation (`deriveBases`) |
| `palette/semantic.ts` | Semantic hues/nudges, protan/deutan separation check |
| `palette/neutral.ts` | Neutral base derivation with chroma floor |
| `palette/dark.ts` | Dark lightness map and dark surfaces |
| `palette/scale.ts` | Shade-scale construction: contrast solving, monotonicity, chroma smoothing, anchor, overrides |
| `palette/generate.ts` | Canonical `generatePalette(config, seed, mode)` assembly incl. side-by-side P3 `wideGamut` values and `extensions.themeOverrides` resolution |
| `palette/mutations.ts` | Override/lock editing helpers and locked-role regeneration |
| `palette/random.ts` | Seeded random *config* generation with similarity/accessibility rejection |
| `generation/types.ts` | Candidate/evaluation/metadata/result types and candidate-count bounds; context type vocabulary |
| `generation/context.ts` | Industry/use-case defaults, context normalization, preference/weight profiles |
| `generation/constraints.ts` | Hard-constraint types and normalization |
| `generation/scoring.ts` | Weight validation/normalization, versioned scoring strategies, candidate evaluation, ranking, constraint-status classification |
| `generation/candidates.ts` | Candidate-seed derivation, context-aware candidate configs, selection + explanations, light/dark materialization, `generateIntelligentPalette`, `reproduceIntelligentGeneration` |
| `generation/metadata.ts` | Stable config fingerprinting and `GenerationMetadata` serialization/parsing |
| `validation/config.ts` | `validateConfig` / `parseConfig` for persisted configs; `validateThemeOverrides` for materialized overrides |
| `validation/failures.ts` | `PaletteEngineError` and structured `PaletteFailureDiagnostic`s |
| `export/*` | `paletteTokens`, CSS/Tailwind v4/DTCG/Figma exporters, `exportPalette` dispatch |

## Public API policy

`src/index.ts` re-exports only consumer-intended surfaces: palette generation, color/contrast helpers, diagnostics, override mutations, random config generation, candidate generation/scoring/metadata, config validation/failure diagnostics, and export formats. Internal helpers (`clamp`, record guards, seed resolution, candidate-config validation, fingerprint internals, constraint normalization) stay module-private and are imported directly by sibling modules, never through the barrel.

One operation has one canonical name. Renamed in 3.0.0: `deriveBases`, `generateSemantic`, `deriveNeutral`, `validateThemeOverrides`, `generatePalette`. Removed duplicates/aliases: `generateDarkPalette` (use `generatePalette(config, seed, 'dark')`), `contrastRatio` (use `contrastValue`), `fromOklchValues`/`toOklchValues` (use `hexFromOklch`/`oklchInfo`).

## Determinism and reproducibility

- `generatePalette` is a pure function of `(config, seed, mode)`. No wall-clock, Math.random (outside seed resolution for omitted seeds), or environment input affects output.
- Intelligent generation records `GenerationMetadata` (seeds, weights, scoring version, config fingerprint) separately from `PaletteConfig`. `reproduceIntelligentGeneration` replays exactly the recorded scoring version/weights and verifies the fingerprint and generation id.
- `finalConfig.extensions.themeOverrides` materializes selected light/dark colors so plain `generatePalette(finalConfig, 0, mode)` reproduces the final palette without any seed.
- Seeds are unsigned 32-bit integers; candidate seeds derive deterministically from `(baseSeed, candidateIndex, normalizedContext)`.

## Validation model

`validateConfig` is the shared frontend/backend contract for persisted `PaletteConfig` JSON (size-capped, prototype-pollution-safe, strict keys). `extensions` is opaque client data that the engine clones but never interprets, except `extensions.themeOverrides`, which is always strictly validated when present. Overrides accept only engine-supported token paths: scale-role `base`/shade keys, `semantic.<name>.base`, and `background.base`/`surface.base`. Locks accept scale roles, `semantic`, and `semantic.<name>`.

Generation entry points validate on the paths where invalid input can reach token materialization (`generatePalette` validates theme overrides and throws `PaletteEngineError` diagnostics; intelligent generation validates the full config first).

## Testing layout

Tests are co-located with the layer they cover (`src/color/`, `src/accessibility/`, `src/palette/`, `src/generation/`, `src/validation/`, `src/export/`), plus root-level production-assurance suites (`src/production-assurance.*.test.ts`) that exercise cross-layer contracts against `fixtures/production-assurance.golden.json`. Property-based tests use fast-check with fixed seeds. Benchmarks live in `bench/` and record measurements without timing gates; `bench/production-baseline.json` is an informational reference.
