import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { BeamSearch, type ProgressEvent } from "./beam-search.js";
import type { CandidateEvaluator, DepthEvaluation, PendingCandidate } from "./candidate-evaluator.js";
import { scoreOfLine } from "./evaluator/score.js";
import type { Candidate, GeneratorContext, MoveGenerator, Position } from "./types.js";

// Feature: refactor-fish, Property 43: Progress event emission correctness
// **Validates: Requirements 14.9**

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

describe("Property 43: Progress event emission correctness", () => {
  it("emits an event iff a Position's penalized score strictly exceeds all previous, never for the root", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.integer({ min: -40, max: 10 }).map((n) => n / 2), { minLength: 1, maxLength: 12 }),
        fc.double({ min: -10, max: 5, noNaN: true }),
        fc.integer({ min: 1, max: 3 }),
        fc.integer({ min: 1, max: 3 }),
        fc.integer({ min: 1, max: 3 }),
        async (scores, rootScore, depth, beamWidth, fanout) => {
          const events: ProgressEvent[] = [];
          const search = new BeamSearch({
            evaluator: fakeEvaluator(scores),
            rootScore,
            onProgress: (e) => events.push(e),
          });
          const result = await search.run(root, depth, beamWidth, fakeGenerator(fanout), {} as GeneratorContext);

          // Expected events, computed independently from the explored lines (root excluded).
          const expected: ProgressEvent[] = [];
          let highest = scoreOfLine(rootScore, 0);
          result.allLines.slice(1).forEach((node, i) => {
            const penalized = scoreOfLine(node.score, node.line.length);
            if (penalized > highest) {
              highest = penalized;
              expected.push({
                score: penalized,
                line: node.line,
                depth: node.line.length,
                positionsTested: i + 1,
              });
            }
          });

          expect(events).toEqual(expected);
          // Never for the root: every event carries a non-empty Line.
          for (const e of events) expect(e.line.length).toBeGreaterThan(0);
          // Strictly increasing scores.
          for (let i = 1; i < events.length; i++) {
            expect(events[i]!.score).toBeGreaterThan(events[i - 1]!.score);
          }
        },
      ),
      { numRuns: 200 },
    );
  });
});
