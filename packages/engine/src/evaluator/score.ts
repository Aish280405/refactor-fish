import type { Metrics, Position, TestOutcome } from "../types.js";
import { computeMetrics } from "./metrics.js";

/** Fixed scoring constants (Requirements 13.2, 13.9). Documented in the engine README. */
export const EVALUATOR_BASELINE = 0;
export const WEIGHTS = {
  cyclomaticComplexity: 1,
  maxNestingDepth: 2,
  functionLength: 0.1,
  duplicatedCode: 1,
  unusedCode: 1,
} as const;
export const MOVE_PENALTY = 0.5;

export interface ScoredPosition {
  metrics: Metrics;
  /** EVALUATOR_BASELINE minus the weighted sum of Metrics. */
  score: number;
}

export interface NotEvaluable {
  notEvaluable: true;
}

/** Score for given Metrics: higher is better, monotonic in every Metric. */
export function scoreOfMetrics(metrics: Metrics): number {
  return (
    EVALUATOR_BASELINE -
    (WEIGHTS.cyclomaticComplexity * metrics.cyclomaticComplexity +
      WEIGHTS.maxNestingDepth * metrics.maxNestingDepth +
      WEIGHTS.functionLength * metrics.functionLength +
      WEIGHTS.duplicatedCode * metrics.duplicatedCode +
      WEIGHTS.unusedCode * metrics.unusedCode)
  );
}

/**
 * Evaluates a Position. A Position that has not passed the Relevant_Test_File
 * (no outcome, or any outcome other than "passed") is not evaluable (13.3).
 */
export function evaluate(
  position: Position,
  testOutcome: TestOutcome | undefined,
): ScoredPosition | NotEvaluable {
  if (!testOutcome || testOutcome.kind !== "passed") return { notEvaluable: true };
  const { metrics } = computeMetrics(position);
  return { metrics, score: scoreOfMetrics(metrics) };
}

/** Score of a Line: final Position score minus Move_Penalty per Move (13.9). */
export function scoreOfLine(finalPositionScore: number, moveCount: number): number {
  return finalPositionScore - moveCount * MOVE_PENALTY;
}
