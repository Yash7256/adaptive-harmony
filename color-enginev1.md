# Color Engine v1 — Current Implementation Reference

This document freezes the behavior of the color engine as it exists before the Color Engine v2 work starts. It is the source of truth for v1 compatibility, migration, and regression snapshots.

Package: `@dr/color-engine`
Entry point: `packages/color-engine/src/index.ts`
Renderer: browser/client only. The backend stores config JSON and never receives computed palettes.

---

## 1. Purpose

The engine takes a small, serializable `PaletteConfig` and deterministically derives a full design-system palette:

- 11 shades for `primary`, `secondary`, `accent`, and `neutral`
- one color each for `success`, `warning`, `error`, and `info`
- contrast helpers and color-format conversion helpers used by the Craftroom UI

There is no network call, no model, and no randomness. The optional `seed` only rotates hues deterministically.

---

## 2. Public API

### Constants

| Export | Value |
| --- | --- |
| `SHADES` | `[50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950]` |
| `SCALE_ROLES` | `['primary', 'secondary', 'accent', 'neutral']` |
| `SEMANTIC_NAMES` | `['success', 'warning', 'error', 'info']` |

### Types

| Export | Meaning |
| --- | --- |
| `Shade` | Union of the 11 shade steps |
| `ScaleRole` | `primary \| secondary \| accent \| neutral` |
| `SemanticRole` | `semantic.success \| semantic.warning \| semantic.error \| semantic.info` |
| `ColorRole` | `ScaleRole \| SemanticRole` |
| `TrackRole` | `ScaleRole \| 'semantic'` |
| `HarmonyMode` | `analogous \| complementary \| triadic \| split-complementary \| tetradic \| monochrome` |
| `Visibility` | `private \| public \| unlisted` |
| `NeutralTint` | `warm \| cool \| neutral` |
| `ColorFormat` | `hex \| rgb \| hsl \| oklch` |
| `HsvValues` | `{ h, s, v }` |
| `PaletteConfig` | Stored config shape, section 3 |
| `Scale` | `Record<Shade, string>` — all values are six-digit lowercase HEX |
| `GeneratedPalette` | Four scales plus `semantic` record |
| `ColorSelection` | `{ role, shade? }` |
| `ContrastCheck` | `{ label, foreground, background, ratio, passesAA }` |
| `ContrastSuggestion` | `{ color, ratio, label, overrideKey }` |

### Functions

| Function | Behavior |
| --- | --- |
| `generatePalette(config, seed = 0)` | Main palette generator |
| `overrideKeyFor(selection)` | Maps a selection to `role.shade`, `role.base`, or `semantic.name.base` |
| `colorForSelection(palette, selection)` | Reads a selected color from a generated palette |
| `setOverride(config, key, color)` | Adds/normalizes one override key |
| `resetOverride(config, key)` | Removes one override key |
| `isEdited(config, key)` | Whether a key has an override |
| `isRoleEdited(config, role)` | Whether any key for a role has an override |
| `setRoleBase(config, role, color)` | Sets a base color for primary/secondary/accent; otherwise writes `role.base` |
| `keysForRole(role)` | All documented override keys for a role |
| `toggleRoleLock(config, role)` | Toggles a lock entry |
| `isRoleLocked(config, role)` | Direct lock or parent `semantic` lock |
| `regenerateUnlocked(config, seed)` | Applies a seeded regeneration while preserving locked roles |
| `contrastRatio(foreground, background)` | WCAG contrast ratio via `culori.wcagContrast` |
| `contrastCheck(label, foreground, background)` | WCAG AA check at threshold `4.5` |
| `toOklchValues(value)` | Color to `{ l, c, h }` |
| `fromOklchValues(values)` | `{ l, c, h }` to HEX |
| `formatColorValue(value, format)` | HEX/RGB/HSL/OKLCH string formatting |
| `parseColorValue(value, format)` | Parses a UI string back to HEX |
| `colorToHsv(value)` | Color to HSV for the custom picker |
| `colorFromHsv(values)` | HSV to HEX for the custom picker |
| `readableTextColor(background, light, dark)` | Picks the higher-contrast text color |
| `suggestFix(selection, palette, background, currentColor)` | Ranks palette colors/text tokens by contrast against a background |

---

## 3. Stored config shape

```ts
interface PaletteConfig {
  schemaVersion: 1
  baseColors: { primary: string; secondary: string | null; accent: string | null }
  harmonyMode: HarmonyMode
  overrides: Record<string, string>
  locks: string[]
  themeModes: { light: boolean; dark: boolean }
  neutralTint: NeutralTint
}
```

Rules enforced by the frontend store and backend validator:

- Color values are normalized to lowercase six-digit HEX.
- Override keys are limited to `role.base`, `role.<shade>`, and `semantic.<name>.base`.
- Locks are limited to known roles.
- `themeModes` must enable at least one mode.
- Computed palettes are never sent to the backend.

`createDefaultConfig()` in the store currently sets:

- `schemaVersion: 1`
- `baseColors.primary` from CSS variable `--accent`, fallback `#000000`
- `harmonyMode: 'analogous'`
- `neutralTint: 'warm'`
- empty `overrides` and `locks`

`normalizePaletteConfig()` accepts only `schemaVersion === 1`, filters invalid overrides/locks, and falls back to the defaults.

---

## 4. Core constants

### Shade lightness targets

```ts
const SHADE_LIGHTNESS = {
  50: 0.97,
  100: 0.94,
  200: 0.88,
  300: 0.81,
  400: 0.72,
  500: 0.63,
  600: 0.54,
  700: 0.45,
  800: 0.36,
  900: 0.28,
  950: 0.18,
}
```

These are absolute OKLCH lightness targets. A small bias based on the source color lightness is added to each target.

### Harmony hue shifts

```ts
const HARMONY_SHIFTS = {
  analogous: { secondary: +30, accent: -30 },
  complementary: { secondary: +180, accent: +24 },
  triadic: { secondary: +120, accent: +240 },
  'split-complementary': { secondary: +150, accent: +210 },
  tetradic: { secondary: +90, accent: +180 },
  monochrome: { secondary: 0, accent: 0 },
}
```

The shift is applied in OKLCH hue space.

### Semantic hue anchors

```ts
const SEMANTIC_HUES = {
  success: 150,
  warning: 88,
  error: 28,
  info: 255,
}
```

Semantic colors use fixed hue families but borrow lightness/chroma from the primary color.

---

## 5. Color conversion and gamut behavior

The engine uses `culori` converters:

- `converter('rgb')` for parsing/normalizing input
- `converter('oklch')` for palette math
- `converter('hsl')` and `converter('hsv')` for picker/UI formats
- `formatHex()` for output
- `clampChroma(color, 'rgb')` before formatting output

Important v1 behavior:

- Invalid or missing input falls back to `#000000`.
- Achromatic colors produce `h ?? 0`, so grays are treated as hue `0`.
- `clampChroma` performs gamut fitting during final formatting. This is a channel-level clamp at the end of the pipeline, not a gamut-aware chroma search.
- All returned colors are lowercase six-digit HEX.

---

## 6. Palette generation algorithm

`generatePalette(config, seed)` does the following:

1. `deriveBases(config, seed)`
2. `semanticBases(config, seed)`
3. Build each scale with `scaleFor(base, options)`
4. Apply per-shade and per-role overrides
5. Apply semantic overrides
6. Return the `GeneratedPalette`

### 6.1 Base derivation

`deriveBases(config, seed)` computes:

```ts
rotation = seed * 37
primary = seed === 0 ? config.baseColors.primary : shiftedColor(primary, rotation)
secondary = config.baseColors.secondary ?? shiftedColor(primary, shift.secondary + rotation, chromaScale, -0.04)
accent = config.baseColors.accent ?? shiftedColor(primary, shift.accent - rotation, chromaScale, +0.03)
neutral = shiftedColor(primary, rotation)
```

Chroma scales:

- secondary: `0.82` normally, `0.55` for monochrome
- accent: `0.95` normally, `0.72` for monochrome
- neutral: `1` before the neutral-specific scale options are applied

`shiftedColor` converts to OKLCH, adds a hue delta, scales chroma, adds a lightness delta, clamps chroma to RGB, and formats to HEX.

### 6.2 Scale generation

`scaleFor(base, options)` accepts:

```ts
{ chromaScale?: number; hueDrift?: number; tint?: NeutralTint }
```

For each shade:

1. `target = SHADE_LIGHTNESS[shade]`
2. `ratio` is the normalized position from shade 950 to shade 50
3. `bias = (baseL - 0.6) * (1 - Math.abs(ratio - 0.45) * 1.1)`
4. `l = target + bias` (or `target + bias * 0.35` for neutrals)
5. `c` is a sine-shaped chroma curve:
   - normal roles: `baseC * chromaScale * (0.24 + 0.76 * sin(π * ratio))`
   - neutral roles: `baseC * chromaScale * (0.16 + 0.34 * sin(π * ratio))`
6. `h`:
   - normal roles: `baseH + hueDrift * (ratio - 0.5)`
   - neutrals: a fixed tint hue (`warm` = primary hue, `cool` = primary hue + 180, `neutral` = 60)
7. Final color is produced by `hexFromOklch(l, c, h)`.

Role-specific options in `generatePalette`:

- primary: no options
- secondary: `hueDrift: -5`, `chromaScale: 0.9`
- accent: `hueDrift: 5`, `chromaScale: 1.05`
- neutral: `chromaScale: 0.28`, `tint: config.neutralTint`

### 6.3 Semantic generation

`semanticBases(config, seed)` computes for each semantic name:

```ts
l = clamp(primaryL - 0.05, 0.38, 0.68)
c = Math.max(0.1, primaryC * 0.9)
h = SEMANTIC_HUES[name] + seed * 17
```

Explicit `semantic.<name>.base` overrides replace the generated value.

---

## 7. Overrides, locks, and regeneration

### Overrides

`applyScaleOverrides` applies overrides in this order:

1. `role.base` override replaces the generated base for that entire scale.
2. Individual `role.<shade>` overrides replace specific shades.

Semantic overrides are applied separately after semantic generation.

### Locks

`isRoleLocked(config, role)` returns true when:

- the role is directly in `config.locks`, or
- the role is `semantic.*` and `'semantic'` is locked.

Locking alone does not write overrides.

### Regeneration

`regenerateUnlocked(config, seed)`:

1. Generates the palette and bases at seed `0`.
2. Generates the palette and bases at the requested seed.
3. Iterates all roles: `primary`, `secondary`, `accent`, `neutral`, `semantic`.
4. For locked roles, keeps current values and existing overrides.
5. For unlocked roles, writes generated values into `overrides`.

This makes regeneration persistent: it materializes the generated colors into config overrides so later edits and saves preserve them.

---

## 8. Contrast helpers

`contrastRatio()` wraps `culori.wcagContrast()` and falls back to `1` for invalid input.

`contrastCheck()` uses a fixed `4.5:1` AA threshold.

`readableTextColor()` compares the WCAG contrast of two candidate text colors against a background and returns the better one.

`suggestFix()` ranks:

- all 11 shades of the selected scale role, or the current semantic color
- `neutral[50]`
- `neutral[950]`

against the worse of the light/dark neutral surfaces and returns the highest-contrast candidate.

There is no APCA support in v1 and no contrast-driven lightness solving.

---

## 9. Color format helpers

- HEX output: uppercase from `formatColorValue`, lowercase from internal normalization.
- RGB: `rgb(r, g, b)` with rounded 0–255 channels.
- HSL: `hsl(h, s%, l%)` with one decimal place.
- OKLCH: `oklch(l c h)` with four decimals for `l`/`c`, one for `h`.
- Parsing accepts function syntax and comma/whitespace/slash separated values.
- HSV round-trip preserves grays by allowing an arbitrary hue with zero saturation.

---

## 10. Consumers

| Consumer | Usage |
| --- | --- |
| `usePaletteStore.ts` | Config creation/normalization, setters, locks, undo/redo, persistence |
| `Builder.tsx` | `generatePalette(config)` for editor and preview |
| `Dashboard.tsx` | Mini swatch strips for saved systems |
| `PreviewCard.tsx` | Renders all generated scales |
| `Inspector.tsx` | Selected token, OKLCH sliders, contrast checks, suggestions |
| `ColorPicker.tsx` | HSV and OKLCH conversion helpers |
| `LeftPanel.tsx` / `MiniTimeline.tsx` | Role selection, lock buttons, manual colors |
| `designSystems.ts` | Sends config only; no generated palette in API payloads |

---

## 11. Tests currently covering v1

`src/features/design-system/state/colorEngine.test.ts` covers:

- determinism for the same config/seed
- seed changes generated colors
- locked roles survive regeneration
- manual overrides on locked roles survive regeneration
- regeneration writes only documented override keys
- override/reset behavior
- HEX/RGB/HSL/OKLCH round trips
- HSV round trips including grays
- invalid numeric parsing

`usePaletteStore.test.ts` covers store-level undo/redo, locks, normalization, and automatic base-color reset behavior.

---

## 12. Known limitations motivating v2

1. **End-stage gamut clamping:** `clampChroma` is applied during final formatting; chroma is not computed as a percentage of the maximum in-gamut chroma.
2. **No anchored primary:** the input base color does not appear exactly at any shade.
3. **Fixed lightness curve:** shade lightness is not solved against WCAG contrast targets.
4. **No perceptual role separation check:** primary/secondary/accent can be too similar for some hues.
5. **Semantic colors are hue-fixed:** they do not meaningfully adapt to the primary hue and are not checked under color-vision deficiency simulation.
6. **Neutral chroma can be too low:** neutral is derived with a small multiplier but has no explicit chroma floor.
7. **No first-class dark palette:** themeModes are stored but palette generation is light-only.
8. **No engine version:** old and new projects cannot select different algorithms.
9. **No APCA option:** Inspector is WCAG-only.
10. **No in-engine exports:** CSS/Tailwind/DTCG/Figma exports are handled by the backend, not the engine.

---

## 13. Compatibility contract for v2

To preserve existing projects:

- Existing configs without `engineVersion` must continue to generate **v1** output.
- New configs created by the app must set `engineVersion: 2`.
- `generatePalette(config)` must dispatch by `config.engineVersion`.
- `generatePaletteV1(config)` must always run the frozen v1 algorithm.
- Golden snapshots in `v1.golden.json` must continue to match `generatePaletteV1`.
- Config sent to the backend remains config-only. The engine version is carried in the backend-supported `extensions.colorEngineVersion` key rather than as a new top-level config field.
