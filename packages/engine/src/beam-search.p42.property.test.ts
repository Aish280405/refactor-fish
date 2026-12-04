import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { BeamSearch } from "./beam-search.js";
import type { CandidateEvaluator, DepthEvaluation, PendingCandidate } from "./candidate-evaluator.js";
import { scoreOfLine } from "./evaluator/score.js";
import type { Candidate, GeneratorContext, MoveGenerator, Position } from "./types.js";

// Feature: refactor-fish, Property 42: Non-regression of the Best_Line
// **Validates: Requirements 14.8, 24.2**

const root: Position = { sourceText: "root", filePath: "target.ts" };

function makeCandidate(id: number): Candidate {
  return {
    move: "InlineVariable",
    displayName: `move ${id}`,
    describe: () => `move ${id}`,
    apply: (p: Position) => ({ ok: true, resultingSource: `${p.sourceText}/${id}` }),
  };
}

function fakeGenerator(fanout: number): MoveGenerator {
  return {
    generate: async () => Array.from({ length: fanout }, (_, i) => makeCandidate(i)),
  } as unknown as MoveGenerator;
}

/** Fake evaluator: every candidate is legal; raw scores come from a script, in order. */
function fakeEvaluator(scores: number[]): CandidateEvaluator {
  let next = 0;
  return {
    evaluateDepth: async (pending: readonly PendingCandidate[]): Promise<DepthEvaluation> => ({
      legal: pending.map((p) => {
        const score = scores[next++ % scores.length]!;
        const position: Position = {
          sourceText: `${p.parent.sourceText}/${p.candidate.displayName}`,
          filePath: p.parent.filePath,
        };
        return {
          status: "legal" as const,
          parent: p.parent,
          candidate: p.candidate,
          position,
          contentHash: position.sourceText,
          metrics: {} as never,
          score,
          cached: false,
        };
      }),
      blunders: [],
      duplicates: [],
      inapplicable: [],
    }),
  } as unknown as CandidateEvaluator;
}

describe("Property 42: Non-regression of the Best_Line", () => {
  it("never returns a Best_Line scoring below the unmodified root; empty Line when nothing improves", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.integer({ min: -40, max: 10 }).map((n) => n / 2), { minLength: 1, maxLength: 12 }),
        fc.double({ min: -10, max: 5, noNaN: true }),
        fc.integer({ min: 1, max: 3 }),
        fc.integer({ min: 1, max: 3 }),
        fc.integer({ min: 1, max: 3 }),
        async (scores, rootScore, depth, beamWidth, fanout) => {
          const search = new BeamSearch({ evaluator: fakeEvaluator(scores), rootScore });
          const result = await search.run(root, depth, beamWidth, fakeGenerator(fanout), {} as GeneratorContext);

          const rootPenalized = scoreOfLine(rootScore, 0);
          // Non-regression.
          expect(result.bestScore).toBeGreaterThanOrEqual(rootPenalized);

          // Best is the maximum over every explored line (root included).
          const max = Math.max(...result.allLines.map((n) => scoreOfLine(n.score, n.line.length)));
          expect(result.bestScore).toBe(max);

          if (max <= rootPenalized) {
            // No improvement: empty Best_Line, root score.
            expect(result.bestLine).toEqual([]);
            expect(result.bestScore).toBe(rootPenalized);
          } else {
            expect(result.bestLine.length).toBeGreaterThan(0);
            expect(result.bestScore).toBeGreaterThan(rootPenalized);
          }
        },
      ),
      { numRuns: 200 },
    );
  });
});
