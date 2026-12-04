// Feature: refactor-fish, Property 37: For any final Position score S and any Line length N ≥ 0, the Line's Score SHALL equal S − N × Move_Penalty, with no deduction when N = 0.
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { MOVE_PENALTY, scoreOfLine } from "./score.js";

/**
 * **Validates: Requirements 13.9**
 */

// Scores are baseline (0) minus non-negative weighted metrics, but the
// arithmetic must hold for any finite score, so generate both signs.
const scoreArb = fc.double({ min: -1e6, max: 1e6, noNaN: true, noDefaultInfinity: true });
const lineLengthArb = fc.integer({ min: 0, max: 50 });

describe("Property 37: Line score arithmetic", () => {
  it("a Line of N Moves scores S - N * Move_Penalty", () => {
    fc.assert(
      fc.property(scoreArb, lineLengthArb, (s, n) => {
        expect(scoreOfLine(s, n)).toBe(s - n * MOVE_PENALTY);
      }),
      { numRuns: 200 },
    );
  });

  it("a Line of 0 Moves has no deduction", () => {
    fc.assert(
      fc.property(scoreArb, (s) => {
        expect(scoreOfLine(s, 0)).toBe(s);
      }),
      { numRuns: 100 },
    );
  });

  it("each additional Move subtracts exactly one Move_Penalty", () => {
    fc.assert(
      fc.property(scoreArb, lineLengthArb, (s, n) => {
        expect(scoreOfLine(s, n) - scoreOfLine(s, n + 1)).toBeCloseTo(MOVE_PENALTY, 6);
      }),
      { numRuns: 200 },
    );
  });
});
