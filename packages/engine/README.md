# @refactor-fish/engine

## Scoring

Constants live in `src/evaluator/score.ts` and are identical for every Position and run.

`score = EVALUATOR_BASELINE - Σ weight × metric`

- Baseline: `EVALUATOR_BASELINE = 0`
- Weights:
  - cyclomatic complexity: 1
  - max nesting depth: 2
  - function length: 0.1
  - duplicated code: 1
  - unused code: 1
- Move_Penalty: `MOVE_PENALTY = 0.5`, subtracted once per Move, so a Line's score is `finalScore - N × 0.5` (no deduction for an empty Line).

A Position that has not passed the Relevant_Test_File is reported as `{ notEvaluable: true }`.
