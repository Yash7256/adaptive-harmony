# Palette diagnostic codes

Diagnostics use schema version `1`. The `code`, `category`, `stage`, and optional token/field context are API contract fields; user interfaces should branch on codes, not message text. Messages and suggested actions are safe for display. Raw exception details belong only in server logs.

| Code | Category | Stage | Meaning |
|---|---|---|---|
| `PALETTE_INVALID_INPUT` | `invalid-input` | `input-validation` | A required input or field has an invalid value. |
| `PALETTE_UNSUPPORTED_CONFIGURATION` | `unsupported-configuration` | `input-validation` | A configuration field or option is unsupported. |
| `PALETTE_UNSUPPORTED_ENGINE_VERSION` | `version-failure` | `input-validation` | The requested engine version is unsupported or conflicting. |
| `PALETTE_INVALID_OVERRIDE` | `override-failure` | `input-validation` / `override-application` | An override path or value is invalid. |
| `PALETTE_CONSTRAINT_UNSATISFIED` | `constraint-failure` | `selection` | A hard constraint cannot be satisfied. |
| `PALETTE_CANDIDATES_REJECTED` | `candidate-failure` | `selection` | All generated candidates failed a hard constraint. |
| `PALETTE_CANDIDATE_GENERATION_FAILED` | `candidate-failure` | `candidate-generation` | A known candidate generation stage failed. |
| `PALETTE_CANDIDATE_EVALUATION_FAILED` | `candidate-failure` | `candidate-evaluation` | Candidate evaluation failed. |
| `PALETTE_RANKING_FAILED` | `ranking-failure` | `ranking` | Candidate ranking failed. |
| `PALETTE_MATERIALIZATION_FAILED` | `materialization-failure` | `materialization` | Generated colors could not be represented as saved overrides. |
| `PALETTE_FINAL_VALIDATION_FAILED` | `final-validation-failure` | `final-validation` | Final output failed validation. |
| `PALETTE_EXPORT_FAILED` | `export-failure` | `export` | A palette could not be serialized. |
| `PALETTE_UNEXPECTED_FAILURE` | `generation-failure` / `export-failure` | Context dependent | An unclassified internal exception occurred. Do not expose its cause. |
| `PALETTE_RESOURCE_LIMIT` | `resource-failure` | Context dependent | A configured resource limit prevented completion. |

`verificationState` distinguishes verified measurements from estimated or unevaluated values. A failed or estimated contrast check must never be represented as verified accessibility compliance. `constraint` carries the constraint name and, when available, actual and required values. `field` and `tokenPath` identify the actionable input location.
