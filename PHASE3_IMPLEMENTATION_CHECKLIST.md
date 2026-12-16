# Phase 3 implementation checklist

Implementation target: shared-engine generation intelligence, without changing `generatePalette()` dispatch, V1 output, or MCP/export seed behavior.

- [ ] Task 13: validate and normalize industry/use-case context; map context to deterministic generation parameters and ranking preferences; cover missing, invalid, and reproducible context.
- [ ] Task 14: generate a bounded set of V2 candidates with stable candidate seeds, IDs, ordering, and measurable variation; benchmark default and maximum counts.
- [ ] Task 15: evaluate contrast, harmony, role/semantic distinction, and scale coherence; apply hard constraints before deterministic weighted ranking.
- [ ] Task 16: explain the selected candidate and real score trade-offs deterministically, without accessibility claims unsupported by diagnostics.
- [ ] Task 17: preserve validated global user overrides after candidate selection and expose post-override evaluation separately from candidate evaluation.
- [ ] Task 18: return separate, serializable generation metadata and support reproduction from the saved config plus metadata; do not add seeds to palette config or tokens.
- [ ] Cross-task verification: all six harmonies, both themes, V1 compatibility, V2 canonical structure, semantic diagnostics, and P3 estimated status.
- [ ] Full engine tests, TypeScript check, production build, and standalone candidate-count benchmarks.

Boundary found during inspection: the engine's current `PaletteConfig` supports global `overrides` only. It has no validated light/dark `themeOverrides` contract. This implementation will preserve current config extensions and global edits without inventing a second theme-override format; theme-specific override application remains owned by the consuming persistence/application layer.
