import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { BeamSearch } from "./beam-search.js";
import type { CandidateEvaluator, DepthEvaluation, PendingCandidate } from "./candidate-evaluator.js";
import { scoreOfLine } from "./evaluator/score.js";
import type { Candidate, GeneratorContext, MoveGenerator, Position } from "./types.js";

// Feature: refactor-fish, Property 41: Best_Line selection correctness
// **Validates: Requirements 14.6, 14.7**

const root: Position = { sourceText: "root", filePath: "target.ts" };

function makeCandidate(id: number): Candidate {
  return {
    move: "InlineVariable",
    displayName: `move ${id}`,
    describe: () => `move ${id}`,
    apply: (p: Position) => ({ ok: true, resultingSource: `${p.sourceText}/${id}` }),
  };
}

/** Fake generator: every position yields `fanout` candidates. */
function fakeGenerator(fanout: number): MoveGenerator {
  return {
    generate: async () => Array.from({ length: fanout }, (_, i) => makeCandidate(i)),
  } as unknown as MoveGenerator;
}

/** Fake evaluator: every candidate is legal; raw scores are drawn from a script, in order. */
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

describe("Property 41: Best_Line selection correctness", () => {
  it("picks the highest penalized score, ties by fewest Moves then earliest found; empty if nothing beats the root", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.integer({ min: -40, max: 10 }).map((n) => n / 2), { minLength: 1, maxLength: 12 }),
        fc.double({ min: -10, max: 5, noNaN: true }),
        fc.integer({ min: 0, max: 3 }),
        fc.integer({ min: 1, max: 3 }),
        fc.integer({ min: 1, max: 3 }),
        async (scores, rootScore, depth, beamWidth, fanout) => {
          const search = new BeamSearch({ evaluator: fakeEvaluator(scores), rootScore });
          const result = await search.run(root, depth, beamWidth, fakeGenerator(fanout), {} as GeneratorContext);

          // Independent selection over all explored Lines (root first, in found order).
          let expected = result.allLines[0]!;
          let expectedScore = scoreOfLine(expected.score, expected.line.length);
          for (const node of result.allLines.slice(1)) {
            const s = scoreOfLine(node.score, node.line.length);
            if (s > expectedScore || (s === expectedScore && node.line.length < expected.line.length)) {
              expected = node;
              expectedScore = s;
            }
          }

          expect(result.bestScore).toBe(expectedScore);
          expect(result.bestLine).toEqual(expected.line);
          expect(result.bestLine.length).toBeLessThanOrEqual(depth);

          const rootPenalized = scoreOfLine(rootScore, 0);
          const beatsRoot = result.allLines
            .slice(1)
            .some((n) => scoreOfLine(n.score, n.line.length) > rootPenalized);
          if (!beatsRoot) expect(result.bestLine).toEqual([]);
          else expect(result.bestLine.length).toBeGreaterThan(0);
        },
      ),
      { numRuns: 200 },
    );
  });
});
