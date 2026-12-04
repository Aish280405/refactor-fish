// Feature: refactor-fish, Property 31: For any two Metrics objects A and B where every field of A is less than or equal to the corresponding field of B, the Score computed from A SHALL be greater than or equal to the Score computed from B, and the Score formula's weights and baseline SHALL be the same constants for every input.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { EVALUATOR_BASELINE, WEIGHTS, scoreOfMetrics } from "./score.js";
import type { Metrics } from "../types.js";

/**
 * **Validates: Requirements 13.2**
 */

const FIELDS = [
  "cyclomaticComplexity",
  "maxNestingDepth",
  "functionLength",
  "duplicatedCode",
  "unusedCode",
] as const satisfies readonly (keyof Metrics)[];

// Metrics are non-negative counts.
const count = fc.nat({ max: 10_000 });

const metricsArb: fc.Arbitrary<Metrics> = fc.record({
  cyclomaticComplexity: count,
  maxNestingDepth: count,
  functionLength: count,
  duplicatedCode: count,
  unusedCode: count,
});

/** A pair (A, B) with A <= B field-wise: B = A + non-negative deltas. */
const orderedPairArb: fc.Arbitrary<[Metrics, Metrics]> = fc
  .tuple(metricsArb, metricsArb)
  .map(([a, delta]) => {
    const b = { ...a };
    for (const f of FIELDS) b[f] = a[f] + delta[f];
    return [a, b];
  });

function closeTo(actual: number, expected: number): void {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(1e-9 * Math.max(1, Math.abs(expected)));
}

describe("Property 31: Score is a fixed, monotonic affine function of Metrics", () => {
  it("A <= B field-wise implies score(A) >= score(B)", () => {
    fc.assert(
      fc.property(orderedPairArb, ([a, b]) => {
        expect(scoreOfMetrics(a)).toBeGreaterThanOrEqual(scoreOfMetrics(b));
      }),
      { numRuns: 200 },
    );
  });

  it("score equals EVALUATOR_BASELINE minus the fixed weighted sum, for every input", () => {
    const baselineSnapshot = EVALUATOR_BASELINE;
    const weightsSnapshot = { ...WEIGHTS };
    for (const f of FIELDS) expect(weightsSnapshot[f]).toBeGreaterThanOrEqual(0);

    fc.assert(
      fc.property(fc.array(metricsArb, { minLength: 1, maxLength: 5 }), (inputs) => {
        for (const m of inputs) {
          const expected =
            baselineSnapshot - FIELDS.reduce((sum, f) => sum + weightsSnapshot[f] * m[f], 0);
          closeTo(scoreOfMetrics(m), expected);
          // Deterministic: the same input gives the same score.
          expect(scoreOfMetrics({ ...m })).toBe(scoreOfMetrics(m));
        }
        // Constants are unchanged after scoring.
        expect(EVALUATOR_BASELINE).toBe(baselineSnapshot);
        expect({ ...WEIGHTS }).toEqual(weightsSnapshot);
      }),
      { numRuns: 200 },
    );
  });

  it("score is affine: score(A + B) = score(A) + score(B) - baseline", () => {
    const zero: Metrics = {
      cyclomaticComplexity: 0,
      maxNestingDepth: 0,
      functionLength: 0,
      duplicatedCode: 0,
      unusedCode: 0,
    };
    expect(scoreOfMetrics(zero)).toBe(EVALUATOR_BASELINE);

    fc.assert(
      fc.property(metricsArb, metricsArb, (a, b) => {
        const sum = { ...a };
        for (const f of FIELDS) sum[f] = a[f] + b[f];
        closeTo(scoreOfMetrics(sum), scoreOfMetrics(a) + scoreOfMetrics(b) - EVALUATOR_BASELINE);
      }),
      { numRuns: 200 },
    );
  });
});
