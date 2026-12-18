# Automatic Engine Trace — Hex to Palette

What happens, step by step and micro-step by micro-step, when a hex code reaches
Adaptive Harmony and the automatic engine generates the complete palette from it.

Scope: the automatic path is `generatePalette(config, seed, mode)` in
`src/palette/generate.ts`. The intelligent candidate layer
(`generateIntelligentPalette`) is covered in Part B — it wraps this exact path
per candidate. Adjacent entry/regeneration/random/export paths are in Part C.

---

## Step 0 — What arrives at the engine

The UI's selected hex is stored as `config.baseColors.primary`
(`src/core/types.ts:31-41`). Everything else in the config steers derivation:

| Field | Controls |
|---|---|
| `baseColors.primary` | The selected hex — the seed of the entire palette |
| `baseColors.secondary` / `accent` | `null` = auto-derive from primary; a hex = use it as that role's base |
| `harmonyMode` | Hue offsets for secondary/accent (6 modes) |
| `neutralTint` | warm / cool / neutral neutral-base hue |
| `overrides` | Manual per-token fixes (highest precedence) |
| `extensions.themeOverrides` | Per-theme (light/dark) materialized values |
| `seed` (arg, default `0`) | Deterministic hue rotations only — never touches primary |
| `mode` (arg, default `'light'`) | Light or dark lightness map + surfaces |

Note: `generatePalette` itself is lenient (it only throws on malformed
`themeOverrides`); strict hex-only validation lives in
`validateConfig`/`parseConfig`, which the UI may or may not call first.

## Step 1 — Entry: two full generation passes (`generate.ts:173-189`)

1. `generatePaletteGamut(..., 'srgb')` builds the returned palette.
2. `generatePaletteGamut(..., 'p3')` re-runs the *identical* algorithm with P3
   gamut fitting, solely to produce `wideGamut` tokens.
3. P3 scale/text tokens are cached (`displayP3Cache`, cleared wholesale at 128
   entries); semantic/background/surface P3 values are derived by converting
   the sRGB results with `p3String`.

## Step 2 — Resolve effective overrides (`generate.ts:14-50`)

1. `extensions.themeOverrides` is strictly validated — malformed structure
   throws `PaletteEngineError` with a structured diagnostic before anything is
   generated.
2. Only the requested mode's (`light`/`dark`) map is read.
3. `{role}.base` keys inside themeOverrides are skipped — they are scalar
   aliases, never scale-rebuild triggers.
4. A theme shade is also skipped if the user manually authored that role's
   `.base` override, so materialized shades never overwrite a scale rebuilt
   from a manual base.
5. Remaining values are normalized (`normalizeColor`: culori parse → RGB →
   lowercase `#rrggbb`).
6. Final merge: `{ ...themeMap, ...config.overrides }` — global manual
   overrides always win over theme values.

## Step 3 — Ingest the primary hex into OKLCH (`src/color/color-space.ts:14-52`)

From here on, **all math is OKLCH** (perceptual lightness/chroma/hue), never RGB
channel math.

1. `parseColor`: trims whitespace, culori-parses any CSS color form, converts
   to RGB.
2. `normalizeColor`: re-emits as lowercase 6-digit hex (so `#F97316` and `#f73`
   both become canonical `#rrggbb` form).
3. `safeColor`: if unparseable, substitutes `#000000` — generation never
   crashes on a bad primary; it anchors on black instead.
4. `oklchInfo(primary)` converts RGB → OKLCH and sanitizes: L clamped to
   `[0,1]` (default 0.6 if non-finite), C ≥ 0 (default 0), and hue: if chroma
   ≤ 0.0008 (achromatic) or hue is NaN/undefined (culori reports this for
   grays), hue falls back to a supplied fallback (0 at this stage) instead of
   propagating NaN. Hue is normalized into `[0,360)`.
5. `primaryHue` is captured once here and reused as the fallback hue for every
   downstream scale (so a gray primary still produces coherent tinted scales
   instead of NaN hues).

## Step 4 — Derive role base colors (`src/palette/harmony.ts:19-61`)

1. `rotation = seed × 37°`.
2. **Primary base = the normalized user hex, unchanged** — seed does not rotate
   it.
3. Harmony shifts by mode (secondary/accent degrees): analogous +30/−30,
   complementary +180/+24, triadic +120/+240, split-complementary +150/+210,
   tetradic +90/+180, monochrome 0/0.
4. Base chroma scale: ×0.86, or ×0.68 for monochrome.
5. **Secondary**: explicit `baseColors.secondary` wins verbatim; otherwise
   `shiftBase(primary, secondaryShift + rotation, chromaScale, −0.03)` — hue
   rotated, chroma scaled, lightness −0.03.
6. **Accent**: explicit wins verbatim; otherwise
   `shiftBase(primary, accentShift − rotation, chromaScale × 1.08, +0.02)`.
7. `shiftBase` reads OKLCH (with primary hue as fallback), then renders through
   `hexFromOklch`: L clamped `[0,1]`, hue normalized, and **chroma fitted to
   gamut** — `fitChroma` caps chroma at `maxChroma(L,H)`, found by
   26-iteration binary search over `[0, 0.4]` for the largest in-sRGB-gamut
   chroma at that lightness/hue (`src/color/gamut.ts:46-67`). Hue and lightness
   are never altered by gamut fitting — only chroma shrinks.
8. Quirk worth knowing: `deriveBases` also computes a neutral internally
   (`src/palette/harmony.ts:38-43`), but `generatePaletteGamut` discards it and
   uses `deriveNeutral` (next step) instead.

## Step 5 — Derive the neutral base (`src/palette/neutral.ts:8-18`)

Separate from Step 4, from the primary directly:

1. Hue: primary hue **+180°** (cool), **+10°** (warm), or **+0°** (neutral),
   plus `seed × 3°`, normalized.
2. Chroma: `clamp(primaryC × 0.1, 0.012, 0.02)` — a near-gray with a guaranteed
   slight tint (never pure gray, never saturated).
3. Lightness: `clamp(primaryL − 0.01, 0.42, 0.72)`.
4. Rendered via the same gamut-fitted `hexFromOklch`.

## Step 6 — Background and (dark) surfaces (`src/palette/dark.ts:28-38`, `generate.ts:63-64,155`)

1. Light mode: background = `overrides['background.base']` if set, else
   `#ffffff`.
2. Dark mode: `darkSurfaces(primary)` — hue = primary hue +6°, chroma =
   `max(0.006, primaryC × 0.08)`; background at L 0.18, surface at L 0.23
   (elevated L 0.28 and text are also computed by this helper but are **not**
   part of `GeneratedPalette` output).
3. Dark background = override ?? derived dark background.
4. Surface (in meta): `overrides['surface.base']` ?? dark surface ??
   **`neutral[50]`** — i.e. in light mode the surface is whatever shade 50 the
   neutral scale produced, after overrides.

## Step 7 — Per-role builder parameters (`generate.ts:65-116`)

Common to all roles: resolved background, `contrastMode: 'wcag'` (hardcoded —
APCA exists in the API but the automatic builder never uses it), the mode's
lightness map, and contrast targets — light `{500: 3, 600: 4.5}`, dark
`{50: 4.5, 100: 3}`.

| Role | Anchor | Chroma scale | Chroma % range | Hue drift |
|---|---|---|---|---|
| primary | **user base (exact)** | 1.0 (dark ×0.85) | 32%–94% | 5° |
| secondary | — | 0.86 (dark ×0.85) | 24%–80% | 6° |
| accent | — | 1.04 (dark ×0.85) | 34%–98% | 7° |
| neutral | — | 0.34 (dark ×0.85) | 5%–14%, min chroma 0.01 | 2° |

Lightness maps — light (`src/palette/scale.ts:8-20`): 50→0.97, 100→0.94,
200→0.88, 300→0.81, 400→0.72, 500→0.63, 600→0.54, 700→0.45, 800→0.36, 900→0.28,
950→0.18. Dark (`src/palette/dark.ts:7-19`): 0.42, 0.38, 0.34, 0.31, 0.28, 0.25,
0.22, 0.19, 0.16, 0.13, 0.10.

## Step 8 — Inside `buildScale` (per role, `src/palette/scale.ts:142-266`)

### 8a. Starting lightnesses

For each shade: `ratio = clamp((map[950] − map[shade]) / (map[950] − map[50]))`
(1 at shade 50 → 0 at 950); `bias = (baseL − 0.6) × (1 − |ratio − 0.45| × 1.1)`;
`L = clamp(map[shade] + bias × 0.6, 0.06, 0.98)`. Net effect: dark primaries
pull the whole ramp darker, light primaries pull it lighter, strongest near the
middle of the scale.

### 8b. Contrast direction

`contrastAt(L=1, C=0)` vs `contrastAt(L=0, C=0)` against the background decides
whether increasing lightness increases contrast (dark backgrounds) or decreases
it (light backgrounds). All later solves move lightness in the correct
direction.

### 8c. Solve the contrast targets (500/600 light; 50/100 dark)

For each target shade (`solveContrast`, `scale.ts:123-178`):

1. Requested target is padded: WCAG +0.06 (absorbs 8-bit HEX rounding loss).
2. `solveLightness` (`src/accessibility/contrast.ts:87-122`) binary-searches
   lightness (36 iterations, hue and chroma held fixed, every candidate
   gamut-fitted through `hexFromOklch`) for the first lightness meeting the
   target; if even L=0 or L=1 can't reach it, it returns that endpoint.
3. The solved color is re-rendered and re-measured; on failure chroma is cut
   ×0.82 and re-solved — up to 14 attempts, ending at chroma 0 (a gray) if
   nothing passes. **Chroma is sacrificed before hue/lightness accuracy.**
4. The shade's lightness is moved to the solution (max if contrast increases
   with lightness, min otherwise) and its solved chroma is remembered as
   `contrastChroma[shade]`, overriding the cosmetic chroma curve in 8g.

### 8d. Enforce the 50↔950 text/background pair ≥ 4.5:1

Current 50 and 950 swatches are measured against each other; if short, the same
solver adjusts shade 50 (light-background logic) or 950 (dark-background logic).

### 8e. Strict monotonicity

Lightnesses are clamped so every step strictly decreases 50→950 (or strictly
increases on ramps where direction flipped), with minimum step 0.004 — but
0.016 below L 0.24, because 8-bit HEX quantization would otherwise collapse
near-black steps into duplicates. Floor 0.06, cap 0.98.

### 8f. Anchor (primary role only)

The shade whose lightness is nearest the user's exact OKLCH lightness becomes
the anchor shade; its lightness is set to the user's exact L, neighbors are
re-spaced outward preserving the minimum steps, and chroma smoothing (8h) skips
pairs touching the anchor. **The anchor wins over contrast targets** — if the
user's hex lands on shade 500/600, that step keeps the user's color even if it
misses 3:1/4.5:1.

### 8g. Per-shade chroma and hue

- `percent = min% + (max% − min%) × sin(π × ratio)` — a bell curve: minimum
  chroma at both ends (50 and 950 stay near-neutral tints), peak mid-scale.
- Hue = `baseHue + drift × (ratio − 0.5)` — e.g. primary drift 5° means +2.5° at
  shade 50 warming to −2.5° at 950.
- Chroma = solved `contrastChroma` if 8c/8d set one, else
  `max(minChroma, gamutCapacity(L, hue) × percent × roleChromaScale)` — i.e.
  chroma is always a fraction of what physically fits in sRGB (or P3 on the P3
  pass, search cap 0.5) at that lightness/hue.

### 8h. Chroma smoothing

Adjacent non-anchor shades may differ by at most 0.12 chroma; the higher one is
reduced, iterated up to 11 passes until stable. This prevents gamut-capacity
cliffs from appearing as saturation spikes/dull patches.

### 8i. Render

Each shade becomes `hexFromOklch(L, C, H)` (sRGB pass) or `p3FromOklch` (P3
pass: chroma capped by `maxP3Chroma`, converted directly OKLCH→P3 without sRGB
clipping, channels rounded to 3 decimals). Finally the anchor shade is
overwritten with the normalized user hex verbatim (`scale.ts:263`) — so the
picked color appears in the output **exactly** (modulo case/3-digit
normalization), even though quantization/gamut work happened around it.

## Step 9 — Manual scale overrides (`generate.ts:125-128`, `scale.ts:276-289`)

1. `{role}.base` override present → the **entire scale is rebuilt** via that
   role's builder with the override as base (for primary, the new base becomes
   the anchor, so it appears exactly; for other roles there is no anchor, so
   their base hex influences but need not appear verbatim).
2. `{role}.{shade}` overrides then replace individual shades exactly
   (normalized, no gamut re-fitting beyond parsing).

## Step 10 — Semantic colors (`src/palette/semantic.ts:45-74`)

1. Base hues fixed: success 150°, warning 88°, error 28°, info 255°, plus
   `seed × 17°`.
2. Each hue nudges **toward the primary hue**: >10° away → only 8° toward it;
   ≤10° away → 60% of the distance. Special cases: red primary pushes error
   +12°; green primary pushes success +10° and error −10°.
3. Lightness = `clamp(primaryL − 0.04, 0.4, 0.66)`; chroma =
   `max(0.1, primaryC × 0.86 × (dark ? 0.85 : 1))` — semantics inherit the
   primary's character.
4. **Color-vision safeguard:** success vs error are simulated through culori
   protanopia/deuteranopia filters; if OKLab ΔE (Euclidean distance in Oklab,
   `src/color/color-space.ts:88-96`) under either simulation is < 0.09, success
   shifts +12° and error −12° until separated.
5. Manual `semantic.{name}.base` overrides replace results.

## Step 11 — Text-on colors and meta (`generate.ts:143-156`)

1. For every shade in every scale, `textOn` = whichever of `#ffffff` /
   `#111111` has higher WCAG contrast against that shade
   (`readableTextColor`, `src/accessibility/contrast.ts:124-131`; WCAG ratio
   itself is `(L1+0.05)/(L2+0.05)` over linearized sRGB luminance,
   `contrast.ts:20-45`).
2. `meta`: `engineVersion: 2`, mode, `contrastMode: 'wcag'`, the seed as
   passed, resolved background, resolved surface. Note: `themeModes` flags in
   the config do **not** gate generation — `mode` is chosen per call.

## Step 12 — Display P3 `wideGamut` (`generate.ts:173-189`)

Keys `--{role}-{shade}`, `--text-on-{role}-{shade}`, `--semantic-{name}`,
`--background`, `--surface`. Scale/text values come from the native P3 pass
(8i); semantic/background/surface are sRGB values converted via `p3String`
(returns null if out of P3 gamut, falling back to the sRGB hex). This is what
CSS export layers inside `@supports (color: color(display-p3 …))`.

## Step 13 — Seed and edge-case summary

- Seed affects **only**: role rotation `seed×37°` (secondary +, accent −),
  semantic rotation `seed×17°`, neutral tint rotation `seed×3°`. Default seed
  0 = pure harmony offsets. Primary hex, lightness maps, targets, and all
  thresholds are seed-independent.
- Achromatic (gray/black/white) primary: hue falls back to 0° everywhere;
  derived bases have ~0 chroma, but scale chroma percentages are fractions of
  gamut capacity, so the resulting scales still get gentle tints at the
  fallback-derived hues instead of NaNs.
- Invalid primary string: silently becomes anchored black `#000000` with a
  full palette around it; only malformed `themeOverrides` throw inside
  `generatePalette`.
- Ultra-vivid primaries (e.g. yellow): contrast solving cuts chroma (×0.82
  steps) rather than failing or shifting hue.

---

# Part B — Intelligent automatic layer (`generateIntelligentPalette`, `src/generation/candidates.ts`)

If the UI uses the candidate engine instead of plain `generatePalette`, each
step above runs unchanged per candidate, wrapped by:

1. **Validate** the full config strictly (`validateCandidateConfig` →
   `validateConfig`); normalize context (industry/use-case/preferences with
   documented defaults; unknown industries fall back to technology defaults
   for profile resolution but are rejected if not in the enum).
2. **Strip** `config.overrides` and `extensions.themeOverrides` for evaluation
   — candidates are judged on generated color only; both are restored/applied
   afterwards.
3. **Candidate seeds**: `deriveCandidateSeed(base, index, context)` =
   `base + index × 0x9E3779B9 + contextSalt` (first 8 hex digits of the context
   fingerprint), unsigned 32-bit. Candidate 0 with no context = the base seed,
   so its palette is identical to plain `generatePalette(config, seed, mode)`.
4. **Contextualize** (`candidates.ts:58-85`): if context exists, *only* derived
   (non-explicit) secondary/accent bases are adjusted — chroma × (tone ×
   saturation × energy factors, clamped 0.62–1.35), lightness ±0.025 if
   contrast preference is high. Primary, explicit secondary/accent, and neutral
   are untouched.
5. **Generate** each candidate via the full Part-A path with its candidate seed
   (`candidates.ts:249-255`).
6. **Evaluate** (`src/generation/scoring.ts`): structural validity gate (all
   tokens parseable, correct mode/engine), then 12 contrast diagnostics (each
   role's 500 on background, each `textOn[500]` on its 500, each semantic on
   background — all AA-normal 4.5) and 6 semantic-separation pairs. Scores
   (0–1, rounded to 6dp): contrast = mean of `clamp((ratio−1)/6)` over
   *verified* pairs only (estimated P3 never counts); harmony = hue alignment
   of secondary/accent/primary 500s vs `deriveBases` expectation;
   distinguishability = OKLab ΔE of role-500 pairs + semantic pairs normalized
   by 0.18; coherence = monotonic-lightness proportion ×0.7 +
   adjacent-chroma-continuity ×0.3. Overall = weighted sum (base weights
   0.35/0.25/0.20/0.20, context-adjusted then normalized).
7. **Hard constraints**: invalid structure, or violated `minimumTextContrast`
   (verified text-on pairs) / `minimumSemanticSeparation`, fails the candidate
   outright — no rank, cannot be selected, regardless of score.
8. **Rank** eligible candidates by overall → contrast → harmony →
   distinguishability → coherence → candidate ID. Selection = top-ranked, or
   the caller's `selectedCandidateId` if it is eligible (otherwise
   `RangeError`). All-fail ⇒ `status: 'no-valid-candidate'` with a structured
   diagnostic — never a "best effort" palette.
9. **Materialize**: the winner's light *and* dark palettes are written into
   `finalConfig.extensions.themeOverrides` (skipping any role/shade/
   background/surface the user manually overrode, and skipping roles with a
   manual `.base`), while `finalConfig.overrides` keeps manual edits
   byte-for-byte. `finalPalette = generatePalette(finalConfig, 0, mode)` then
   reproduces the winner with seed 0 — no candidate seed persists in the
   config.
10. **Post-override honesty**: the final palette is re-evaluated
    (`stage: 'post-overrides'`); `finalConstraintStatus` reports `passed` /
    `failed` / `unverified` (estimated P3 contrast for a hard contrast
    constraint) **without** mutating manual overrides.
11. **Metadata**: `GenerationMetadata` (separate from config) records
    base/candidate seeds, selected ID, candidate count, scoring version +
    weights, mode, context, hard constraints, and a stable config fingerprint
    (FNV-1a-style double hash over stable-stringified config).
    `reproduceIntelligentGeneration` replays with the recorded scoring
    version/weights and verifies fingerprint, generation ID, selection, and
    seed — exact reproduction or an explicit error.
12. **Explanation**: the returned explanation object lists each dimension's
    score and weighted contribution plus any trade-offs where a rival beat the
    winner on a single dimension — computed from the same numbers, no LLM.

---

# Part C — Adjacent paths (entry, regeneration, random, export)

## C1. UI-side entry gate (`src/palette/mutations.ts:54-65`)

- `setRoleBase` silently **rejects anything that isn't a 6-digit hex**
  (`#rrggbb`) — 3-digit hex, `rgb()`, or named colors leave the config
  unchanged. (Persisted-config validation is slightly more lenient:
  `validateConfig` accepts 3- or 6-digit hex and expands 3→6.)
- For primary/secondary/accent it writes `baseColors[role]` *and deletes* any
  manual `{role}.base` override, so a fresh pick supersedes a previous manual
  base. For neutral/semantic roles a pick instead becomes an override.
- If the picker works in HSV, `colorFromHsv`/`colorToHsv`
  (`src/color/format.ts`) convert with clamped channels — the engine itself
  only ever receives the resulting hex string.

## C2. Regeneration with locked roles (`regenerateUnlocked`, `mutations.ts:91-123`)

- Generates the current palette (seed 0) and the next palette (new seed).
- Locked roles (via `locks`, incl. `semantic` covering `semantic.*`) copy their
  **current** base/shade/semantic values into `overrides` — except keys already
  manually overridden, which are preserved untouched. Unlocked roles get the
  new seed's values materialized the same way.
- So a seed change (or a primary re-pick followed by regeneration) never
  disturbs locked roles or existing manual edits.

## C3. Random automatic primary (`generateRandomPaletteConfig`, `src/palette/random.ts`)

- Mulberry32 PRNG from the seed samples a primary directly in OKLCH (L
  0.42–0.70, C 0.10–0.24, H 0–360°), plus a random harmony mode and neutral
  tint; secondary/accent start `null` so they derive from it as in Step 4.
- Candidates too similar to `history` (OKLCH distance < 0.22) are
  rejected/resampled; each candidate must pass `validateConfig` and an
  accessibility screen in **both** themes (neutral text pairs ≥ 4.5:1,
  primary-600 and all semantics ≥ 3:1 on the background, all tokens valid
  hex). Failures get one nudged retry (L ±0.08, C ±0.04, H ±18°), and after
  the attempt budget (default 10) it falls back to a deterministic safe
  config.

## C4. Downstream tokenization/export (`src/export/`)

- `paletteTokens` flattens the palette in fixed order: each role's shades each
  followed by its `textOn`, then semantics, background, surface.
- CSS emits three layers: hex `:root` fallback, P3 values inside `@supports`,
  OKLCH values inside `@supports`. Tailwind v4 emits OKLCH `@theme` variables
  plus a P3 block from `wideGamut`. DTCG nests tokens by name with hex
  `$value` plus a `com.craftroom.oklch` extension; Figma emits variables per
  mode (Light/Dark).

## C5. On-demand diagnostics (not part of automatic generation)

`diagnoseContrastPairs` / `diagnoseSemanticDistinction` /
`simulateColorVision` / `suggestFix` are on-demand APIs — they don't run during
plain automatic generation (only the intelligent layer's scoring uses the
shared diagnostics internally, as covered in Part B).
