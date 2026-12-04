import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { BeamSearch } from "./beam-search.js";
import type { CandidateEvaluator, DepthEvaluation, PendingCandidate } from "./candidate-evaluator.js";
import type { Candidate, GeneratorContext, MoveGenerator, Position } from "./types.js";

// Feature: refactor-fish, Property 39: Beam selection correctness
// **Validates: Requirements 14.2**

const root: Position = { sourceText: "root", filePath: "target.ts" };

function makeCandidate(id: number): Candidate {
  return {
    move: "InlineVariable",
    displayName: `${id}`,
    describe: () => `move ${id}`,
    apply: (p: Position) => ({ ok: true, resultingSource: `${p.sourceText}/${id}` }),
  };
}

/** Deterministic string hash used to derive a fake tree from a seed table. */
function hash(s: string): number {
  let h = 7;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h;
}

interface Tree {
  fanoutOf(path: string): number;
  scoreOf(path: string): number;
}

function makeTree(fanouts: number[], scores: number[]): Tree {
  return {
    fanoutOf: (path) => fanouts[hash(path) % fanouts.length]!,
    scoreOf: (path) => scores[hash(`s${path}`) % scores.length]!,
  };
}

function fakeGenerator(tree: Tree, calls: string[]): MoveGenerator {
  return {
    generate: async (p: Position) => {
      calls.push(p.sourceText);
      return Array.from({ length: tree.fanoutOf(p.sourceText) }, (_, i) => makeCandidate(i));
    },
  } as unknown as MoveGenerator;
}

function fakeEvaluator(tree: Tree): CandidateEvaluator {
  return {
    evaluateDepth: async (pending: readonly PendingCandidate[]): Promise<DepthEvaluation> => ({
      legal: pending.map((p) => {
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
          score: tree.scoreOf(position.sourceText),
          cached: false,
        };
      }),
      blunders: [],
      duplicates: [],
      inapplicable: [],
    }),
  } as unknown as CandidateEvaluator;
}

describe("Property 39: Beam selection correctness", () => {
  it("expands only kept Positions, keeps at most Beam_Width by score, never expands a kept Position without moves", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.integer({ min: 0, max: 4 }), { minLength: 1, maxLength: 8 }),
        // Small score range so ties occur.
        fc.array(fc.integer({ min: -10, max: 10 }), { minLength: 1, maxLength: 12 }),
        fc.integer({ min: 1, max: 4 }),
        fc.integer({ min: 1, max: 4 }),
        async (fanouts, scores, depth, beamWidth) => {
          const tree = makeTree(fanouts, scores);
          const calls: string[] = [];
          const search = new BeamSearch({ evaluator: fakeEvaluator(tree), rootScore: 0 });
          const result = await search.run(root, depth, beamWidth, fakeGenerator(tree, calls), {} as GeneratorContext);

          // Independent model of the beam.
          const expectedCalls: string[] = [];
          const expectedLines: string[] = ["root"];
          let beam: string[] = ["root"];
          for (let d = 1; d <= depth && beam.length > 0; d++) {
            const children: string[] = [];
            for (const path of beam) {
              expectedCalls.push(path);
              for (let i = 0; i < tree.fanoutOf(path); i++) children.push(`${path}/${i}`);
            }
            expectedLines.push(...children);
            beam = children
              .map((path, i) => ({ path, i, score: tree.scoreOf(path) }))
              .sort((a, b) => b.score - a.score || a.i - b.i)
              .slice(0, beamWidth)
              .map((x) => x.path);
            // Fewer than Beam_Width children means all are kept.
            if (children.length <= beamWidth) expect([...beam].sort()).toEqual([...children].sort());
            expect(beam.length).toBe(Math.min(children.length, beamWidth));
          }

          // Only kept Positions are expanded (each once, in rank order per depth).
          expect(calls).toEqual(expectedCalls);
          // Explored Positions are exactly the children of expanded Positions.
          expect(result.allLines.map((n) => n.position.sourceText)).toEqual(expectedLines);
          // Moves in a Line are bounded by depth.
          for (const n of result.allLines) expect(n.line.length).toBeLessThanOrEqual(depth);
          // A Position with no Legal_Move never appears as a parent of an explored Position.
          for (const n of result.allLines.slice(1)) {
            const parent = n.position.sourceText.slice(0, n.position.sourceText.lastIndexOf("/"));
            expect(tree.fanoutOf(parent)).toBeGreaterThan(0);
          }
        },
      ),
      { numRuns: 200 },
    );
  });
});
