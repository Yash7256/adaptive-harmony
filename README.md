# Adaptive Harmony

`@dr/adaptive-harmony` — Craftroom's client-side palette engine. It turns a small config-only payload into a complete palette and provides contrast, color-space conversion, candidate generation, and export helpers.

The backend never receives computed palettes. Palette config is the only persisted payload; computed colors always derive from it deterministically.

This package has a single generation engine. `GeneratedPalette.engineVersion` is the literal `2` on every generated artifact; it identifies the artifact format and is not a selection input. `PaletteConfig` has no engine-version field. See the [3.0.0 changelog entry](CHANGELOG.md) for migration notes from 2.x.

---

## Architecture

| Layer | Modules | Responsibility |
| --- | --- | --- |
| `src/core/` | `types.ts`, `record.ts`, `seed.ts` | Domain types/constants, record guards, seed resolution |
| `src/color/` | `math.ts`, `gamut.ts`, `color-space.ts`, `format.ts` | Hue/clamp math, gamut fitting, parsing/conversion, value formatting |
| `src/accessibility/` | `contrast.ts`, `diagnostics.ts` | WCAG/APCA contrast, pair diagnostics, semantic distinction, color-vision simulation |
| `src/palette/` | `harmony.ts`, `semantic.ts`, `neutral.ts`, `dark.ts`, `scale.ts`, `generate.ts`, `mutations.ts`, `random.ts` | Role derivation, shade scales, canonical palette generation, overrides/locks, random configs |
| `src/generation/` | `types.ts`, `context.ts`, `constraints.ts`, `scoring.ts`, `candidates.ts`, `metadata.ts` | Industry/use-case context, hard constraints, candidate scoring/ranking, candidate generation/selection, reproducible metadata |
| `src/validation/` | `config.ts`, `failures.ts` | Persisted-config validation and structured failure diagnostics |
| `src/export/` | `tokens.ts`, `css.ts`, `tailwind.ts`, `dtcg.ts`, `figma.ts` | Token generation and CSS/Tailwind/DTCG/Figma exporters |
| `src/index.ts` | — | Controlled public API only |

Dependencies flow one way between layers (core → color → accessibility → palette → generation), with validation as a leaf-side dependency of palette/generation and export depending on validation failures. There are no circular dependencies. Internal helpers that are not part of the public API are not re-exported from `src/index.ts`. Full details: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

---

## Generation behavior

- **Gamut-aware chroma:** hue and lightness are held while chroma is reduced to fit sRGB; no end-stage channel clamping.
- **Achromatic safety:** grays get a usable fallback hue instead of `NaN`.
- **Anchored primary:** the input HEX appears exactly at its nearest scale step. If a contrast target conflicts with the anchor, the anchor wins.
- **Contrast targets:** `600 ≥ 4.5:1` and `500 ≥ 3:1` on white; `50`/`950` form a ≥ `4.5:1` text/background pair. Vivid yellows reduce chroma instead of failing.
- **Strict monotonicity:** every scale has strictly decreasing OKLCH lightness from `50` to `950`.
- **Chroma continuity:** generated adjacent non-anchor shades are limited to `0.12` OKLCH chroma difference. This reduces measured gamut-capacity spikes; an exact primary anchor and explicit user overrides retain their original values.
- **Automatic text colors:** each swatch gets a `textOn` choice from WCAG or APCA.
- **Hue drift:** light shades drift warmer by up to `+7°`; dark shades drift cooler.
- **Semantics:** success/warning/error/info nudge toward the primary hue, move away near red/green conflicts, and are checked under protan/deutan simulation.
- **Dark mode:** separate lightness map, `L ≈ 0.18` background, 15% chroma reduction, lighter elevated surfaces, and a fresh contrast solve. Dark targets apply to the light end of each scale (`50 ≥ 4.5:1`, `100 ≥ 3:1` against the dark background); the anchor still wins if it occupies one of those steps.
- **Harmony derivation:** `HARMONY_SHIFTS` documents secondary/accent hue deltas for the six modes; seeded rotation is applied to role hues while the configured primary remains the anchor. Achromatic primaries use a stable fallback hue.
- **Contrast diagnostics:** `diagnoseContrastPairs()` evaluates explicit UI pairs with WCAG 2.1 thresholds: AA normal text 4.5:1, AA large text 3:1, AAA normal text 7:1, AAA large text 4.5:1, and non-text components 3:1. sRGB results retain verified `pass`/`fail` statuses. A pair containing Display P3 is measured through an sRGB approximation and reports `verificationState: 'estimated'`, `calculationColorSpace: 'srgb-approximation'`, and `status: 'estimated'`; it never reports a verified P3 pass/fail. Missing or invalid colors return `invalid` with `verificationState: 'not-evaluated'`; diagnostics never alter palette values.
- **Semantic distinction:** `diagnoseSemanticDistinction()` reports all six pairwise semantic OKLab distances. A distance below 0.09 is a warning and below 0.045 is a failure; these are product heuristics, not accessibility thresholds or certification.
- **Color-vision simulation:** `simulateColorVision()` applies the full-severity Machado, Oliveira & Fernandes matrices to linear-light sRGB and encodes the result back to sRGB. The simulation is diagnostic only and does not replace canonical palette colors. Reference: [Machado et al. (2009)](https://profs.ic.uff.br/~laffernandes/content/publications/journal/2009_tvcg_15%286%29/machado_oliveira_fernandes-tvcg-15%286%29-2009-corrected.pdf).
- **Color spaces:** `convertColorSpace()` requires explicit source and destination identities (`srgb`, `display-p3`, or `oklch`). P3 output is converted directly from OKLCH without passing through sRGB; conversion to sRGB uses the engine's deterministic chroma fitting. `isInGamut()` and `isInP3Gamut()` test the destinations separately. CSS export retains sRGB fallback values and uses P3-specific values inside the Display P3 feature query.

Harmony hue offsets in degrees (secondary / accent):

| Harmony | Offsets |
| --- | --- |
| Analogous | +30 / −30 |
| Complementary | +180 / +24 |
| Triadic | +120 / +240 |
| Split-complementary | +150 / +210 |
| Tetradic | +90 / +180 |
| Monochrome | 0 / 0 |

The seeded hue rotation is `seed × 37°` for secondary and the inverse for accent. Neutral rotation is intentionally reduced. Scale colors are generated in OKLCH with explicit sRGB or P3 gamut fitting; 8-bit HEX near black needs a larger minimum OKLCH lightness interval to remain strictly monotonic after quantization.

---

## Exports

```ts
const palette = generatePalette(config)
exportPalette(palette, 'css')         // hex fallback + P3 + OKLCH @supports
exportPalette(palette, 'tailwind-v4') // @theme variables
exportPalette(palette, 'dtcg')        // DTCG JSON
exportPalette(palette, 'figma')       // Figma variables JSON
```

---

## Context-aware candidate generation

`generateIntelligentPalette(config, request)` generates, evaluates, ranks, and materializes a deterministic candidate set from any valid config.

```ts
const result = generateIntelligentPalette(config, {
  seed: 42,
  candidateCount: 5,
  mode: 'light',
  context: { industry: 'finance', useCase: 'saas-dashboard' },
  constraints: { minimumTextContrast: 4.5 },
})

if (result.status === 'selected') {
  result.selectedCandidate     // generated candidate and pre-edit evaluation
  result.candidateEvaluation   // explicit candidate-stage evaluation (`stage: 'candidate'`)
  result.finalConfig           // saved config with materialized light/dark themeOverrides and preserved manual overrides
  result.finalPalette          // selected palette after validated global overrides (`generatePalette(finalConfig, 0, mode)`)
  result.finalEvaluation       // post-override evaluation (`stage: 'post-overrides'`)
  result.finalConstraintStatus // 'passed' | 'failed' | 'unverified'
  result.metadata              // persist separately from PaletteConfig
}
```

- Supported industries: technology, finance, healthcare, education, ecommerce, gaming, food-beverage, media-entertainment, and travel-hospitality. Supported use cases are SaaS dashboard, marketing website, ecommerce storefront, mobile application, enterprise application, data visualization, landing page, and content platform (use their kebab-case `UseCase` values).
- Context resolves to documented tone, saturation, contrast, and energy preferences. It changes derived secondary/accent generation inputs, candidate-seed derivation, default candidate count, and ranking weights; it does not substitute industry-specific palettes. With no context, candidate zero uses the same seed and palette as `generatePalette(config, seed, mode)`.
- Candidate count is bounded from 2 to 12. The default is 5, adjusted to 4 for low-energy contexts and 6 for high-energy contexts. Candidate seeds use a stable 32-bit derivation over the base seed, candidate index, and normalized context.
- Scoring strategies are registered explicitly by version in `SCORING_STRATEGIES` (currently version `1`, `SUPPORTED_SCORING_VERSIONS`). Scoring version 1 normalizes contrast, harmony, distinguishability, and scale-coherence metrics to 0–1 and combines them with weights that sum to 1 (base weights: 0.35, 0.25, 0.20, and 0.20). `evaluatePaletteCandidate()` and `validateWeights()` reject missing, unexpected, negative, non-finite, or zero-total weight objects; omitting `weights` uses the selected scoring version's default weights. Ties resolve by overall score, dimension scores, then candidate ID. Scores are rounded to six decimals.
- Invalid palette structure and configured `minimumTextContrast` / `minimumSemanticSeparation` violations are hard constraints. Hard failures receive no rank and cannot be selected. If all candidates fail, the result is `no-valid-candidate`; it does not call a failed candidate accessible or best.
- Contrast evaluation uses the shared contrast diagnostic and only verified values contribute to the score. Estimated Display P3 contrast is never treated as verified or allowed to satisfy a configured hard contrast constraint. Semantic separation uses the shared OKLab diagnostic. Coherence measures scale lightness ordering and adjacent chroma continuity; these are generation-quality signals, not accessibility claims.
- Explanations list all four measured score contributions and trade-offs actually present in competing candidates. They are deterministic and do not use an LLM.
- Existing `PaletteConfig.overrides` are omitted while candidates are evaluated, then preserved untouched on `finalConfig.overrides`. Generated light and dark candidate colors are materialized into `finalConfig.extensions.themeOverrides` (while preserving `{role}.base` compatibility and manual edits), so `generatePalette(finalConfig, 0, mode)` and backend MCP/export consumers reproduce the final light and dark palettes without needing a candidate seed.
- Candidate eligibility (`candidateEvaluation` / `status`) and post-override validity (`finalEvaluation` / `finalConstraintStatus`) are kept distinct. If manual overrides cause the final palette to fail a constraint or contain unverified contrast for a contrast constraint, `finalConstraintStatus` is `'failed'` or `'unverified'` and `finalEvaluation.constraintFailures` reports the diagnostics while manual overrides remain untouched.
- `finalConfig` contains no candidate seed; `GenerationMetadata` records base/candidate seeds, candidate count, context, mode, engine artifact version, scoring version/weights, and a normalized config fingerprint. `reproduceIntelligentGeneration()` selects the scoring strategy and weights recorded in `metadata` rather than silently substituting the latest scoring version, and rejects unsupported scoring versions with a `TypeError`.

Run `npm run benchmark:intelligence` to record average, median, and p95 selection times for the default and maximum candidate counts. The benchmark records measurements without an arbitrary timing gate.

---

## Tests

- `src/palette/hue-strip.golden.json`: 360-hue primary scales, regenerated only through reviewed golden updates.
- `fixtures/production-assurance.golden.json`: canonical token contract across harmonies, themes, seeds, overrides, and intelligent materialization. Regenerate with `UPDATE_PRODUCTION_ASSURANCE_GOLDEN=1 npm test` (see `src/production-assurance.golden.test.ts`) after reviewing token diffs.
- `src/palette/generate.test.ts`: fast-check properties for gamut, monotonicity, contrast, determinism, edge inputs, dark mode, and APCA.
- `src/production-assurance.property.test.ts`: property-based coverage for parsing, gamut boundaries, themes, overrides, exports, and diagnostics.

Run all checks from the repo root:

```bash
npm install
npm run typecheck
npm test
npm run build
```

The package emits ESM and TypeScript declarations in `dist/`. Palette generation remains deterministic and config-only; the backend stores config JSON and never receives computed palettes.
