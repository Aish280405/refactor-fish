// Feature: refactor-fish, Property 19: LLM candidate pipeline parity
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { arbitraryPosition, arbitraryTestOutcome, FakeLLMProvider, FakeTestRunner } from "../test-utils/index.js";
import { CandidateEvaluator } from "./candidate-evaluator.js";
import { LLMMoveGenerator } from "./llm-move-generator.js";
import { createTestCache } from "./test-cache.js";
import type { Candidate, DiscardLogEntry, Position } from "./types.js";

function deterministicStyleCandidate(resultingSource: string): Candidate {
  return {
    move: "RemoveUnused",
    displayName: "deterministic-style",
    describe: () => "deterministic-style move",
    apply: () => ({ ok: true, resultingSource }),
  };
}

async function evaluateOne(candidate: Candidate, parent: Position, outcome: Parameters<typeof FakeTestRunner.prototype.setOutcome>[1]) {
  const runner = new FakeTestRunner({ defaultOutcome: outcome });
  const evaluator = new CandidateEvaluator({
    testRunner: runner,
    cache: createTestCache(),
    relevantTestFile: "target.test.ts",
  });
  const result = await evaluator.evaluateDepth([{ parent, candidate }]);
  return { result, runner };
}

describe("Property 19: LLM candidate pipeline parity", () => {
  /**
   * **Validates: Requirements 9.2**
   */
  it(
    "treats an LLM candidate and a deterministic-style candidate with the same resulting source identically",
    async () => {
      await fc.assert(
        fc.asyncProperty(
          arbitraryPosition(),
          fc.integer({ min: 0, max: 1000 }),
          arbitraryTestOutcome(),
          async (position, value, outcome) => {
            const resultingSource = `${position.sourceText}\nexport const llmAdded = ${value};\n`;
            const provider = new FakeLLMProvider({ proposals: [{ title: "llm", resultingSource }] });
            const discardLog: DiscardLogEntry[] = [];
            const [llm] = await new LLMMoveGenerator().generate(position, { llmProvider: provider, discardLog });
            expect(llm).toBeDefined();
            expect(llm!.move).toBe("LLMMove");

            const det = deterministicStyleCandidate(resultingSource);
            const a = await evaluateOne(llm!, position, outcome);
            const b = await evaluateOne(det, position, outcome);

            // Same test execution.
            expect(a.runner.runSources).toEqual([resultingSource]);
            expect(b.runner.runSources).toEqual(a.runner.runSources);

            // Same classification.
            expect(a.result.legal.length).toBe(b.result.legal.length);
            expect(a.result.blunders.length).toBe(b.result.blunders.length);
            expect(a.result.legal.length + a.result.blunders.length).toBe(1);
            expect(a.result.duplicates).toHaveLength(0);
            expect(a.result.inapplicable).toHaveLength(0);

            // Same scoring and hashing.
            const [la] = a.result.legal;
            const [lb] = b.result.legal;
            if (la && lb) {
              expect(la.score).toBe(lb.score);
              expect(la.metrics).toEqual(lb.metrics);
              expect(la.contentHash).toBe(lb.contentHash);
              expect(la.position).toEqual(lb.position);
            }

            // Same blunder details.
            const [ba] = a.result.blunders;
            const [bb] = b.result.blunders;
            if (ba && bb) {
              expect(ba.annotation).toBe(bb.annotation);
              expect(ba.failingTests).toEqual(bb.failingTests);
              expect(ba.failureReason).toBe(bb.failureReason);
              expect(ba.errorMessage).toBe(bb.errorMessage);
              expect(ba.contentHash).toBe(bb.contentHash);
            }

            // Both kinds share one path: same-depth dedup applies across them.
            const mixedRunner = new FakeTestRunner({ defaultOutcome: outcome });
            const mixed = await new CandidateEvaluator({
              testRunner: mixedRunner,
              cache: createTestCache(),
              relevantTestFile: "target.test.ts",
            }).evaluateDepth([
              { parent: position, candidate: det },
              { parent: position, candidate: llm! },
            ]);
            expect(mixedRunner.callCount).toBe(1);
            expect(mixed.duplicates).toHaveLength(1);
          },
        ),
        { numRuns: 100 },
      );
    },
    300_000,
  );
});
