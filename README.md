# @dr/color-engine

Craftroom’s client-side color engine. It turns a small config-only payload into a complete palette and provides contrast, conversion, export, and migration helpers.

The backend never receives computed palettes. Engine version is carried through `extensions.colorEngineVersion` so the strict backend config validator stays unchanged.

---

## Versioning

| Config state | Engine | Notes |
| --- | --- | --- |
| No `engineVersion` | v1 | Existing projects keep their exact old output |
| `engineVersion: 1` | v1 | Explicit legacy project |
| `engineVersion: 2` | v2 | New projects and upgraded projects |

`generatePalette(config, seed = 0, mode = 'light')` dispatches automatically. `generatePaletteV1()` and `generatePaletteV2()` are available for explicit previews and migration diffs.

Use `upgradeToV2()` in the palette store to opt a legacy project into v2. The builder shows a before/after token diff before confirmation.

---

## Modules

| File | Responsibility |
| --- | --- |
| `types.ts` | Public config, palette, contrast, and export types |
| `gamut.ts` | Parsing, OKLCH helpers, sRGB/P3 gamut checks, ΔE |
| `scale.ts` | Scale lightness targets, contrast solving, monotonicity, anchor, text colors |
| `harmony.ts` | Harmony hue shifts and perceptual role separation |
| `semantic.ts` | Semantic hues, primary nudges, protan/deutan checks |
| `neutral.ts` | Neutral base derivation with a `0.012–0.02` chroma floor |
| `contrast.ts` | `wcagRatio()`, `apca()`, `solveLightness()` |
| `diagnostics.ts` | Typed WCAG pair checks, semantic separation, and color-vision simulation |
| `dark.ts` | Dark-mode lightness map and surfaces |
| `v1.ts` | Frozen v1 implementation |
| `v2.ts` | v2 palette assembly |
| `palette.ts` | Version dispatch |
| `mutations.ts` | Overrides, locks, regeneration |
| `format.ts` | HEX/RGB/HSL/OKLCH/HSV formatting |
| `export/` | CSS, Tailwind v4, DTCG, and Figma exporters |
| `index.ts` | Public API only |

`color-enginev1.md` documents the frozen v1 behavior, constants, and limitations.

---

## v2 behavior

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

V2 hue offsets in degrees (secondary / accent):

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

## Tests

- `v1.golden.json`: 50 frozen v1 palettes.
- `v2.hue-strip.golden.json`: 360-hue v2 primary scales.
- `colorEngine.v2.test.ts`: fast-check properties for gamut, monotonicity, contrast, determinism, edge inputs, dark mode, APCA, and `<10 ms` average generation.
- `v1-parity.test.ts`: verifies the frozen v1 module matches the original algorithm across colors, seeds, harmonies, and tints.

Run all checks from the repo root:

```bash
npm install
npm test
npm run build
```

The package emits ESM and TypeScript declarations in `dist/`. The frontend and backend consume the same versioned package; palette generation remains deterministic and config-only.
