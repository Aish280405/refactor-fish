import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { FakeTestRunner } from "../test-utils/index.js";
import { CandidateEvaluator } from "./candidate-evaluator.js";
import { createTestCache } from "./test-cache.js";
import type { Candidate, Position, TestOutcome } from "./types.js";

// Feature: refactor-fish, Property 22: TestOutcome classification
// **Validates: Requirements 10.1, 10.2, 10.3, 10.4, 10.8**

const parent: Position = { sourceText: "export function f() {\n  return 1;\n}\n", filePath: "target.ts" };
const resultingSource = "export function f() {\n  return 2;\n}\n";

function makeCandidate(description: string): Candidate {
  return {
    move: "InlineVariable",
    displayName: "Test move",
    describe: () => description,
    apply: () => ({ ok: true, resultingSource }),
  };
}

const failureArb = fc.record({
  testName: fc.string({ minLength: 1, maxLength: 20 }),
  message: fc.option(fc.string({ maxLength: 30 }), { nil: undefined }),
});

const outcomeArb: fc.Arbitrary<TestOutcome> = fc.oneof(
  fc.constant<TestOutcome>({ kind: "passed" }),
  fc.array(failureArb, { minLength: 1, maxLength: 5 }).map((failures): TestOutcome => ({ kind: "failed", failures })),
  fc.string({ minLength: 1, maxLength: 30 }).map((message): TestOutcome => ({ kind: "error", message })),
  fc.constant<TestOutcome>({ kind: "timeout" }),
);

describe("Property 22: TestOutcome classification", () => {
  it("classifies Legal_Move iff passed; otherwise a ?? Blunder with failure details", async () => {
    await fc.assert(
      fc.asyncProperty(outcomeArb, fc.string({ minLength: 1, maxLength: 30 }), async (outcome, description) => {
        const runner = new FakeTestRunner({ outcomes: { [resultingSource]: outcome } });
        const evaluator = new CandidateEvaluator({
          testRunner: runner,
          cache: createTestCache(),
          relevantTestFile: "target.test.ts",
        });

        const res = await evaluator.evaluateDepth([{ parent, candidate: makeCandidate(description) }]);

        expect(res.legal.length + res.blunders.length).toBe(1);

        if (outcome.kind === "passed") {
          expect(res.legal).toHaveLength(1);
          expect(res.blunders).toHaveLength(0);
          expect(res.legal[0].status).toBe("legal");
          return;
        }

        expect(res.legal).toHaveLength(0);
        expect(res.blunders).toHaveLength(1);
        const b = res.blunders[0];
        expect(b.status).toBe("blunder");
        expect(b.annotation).toBe("??");
        expect(b.moveDescription).toBe(description);

        if (outcome.kind === "failed") {
          expect(b.failingTests).toEqual(outcome.failures);
          expect(b.failureReason).toBeUndefined();
        } else if (outcome.kind === "timeout") {
          expect(b.failureReason).toBe("timeout");
          expect(b.failingTests).toEqual([]);
        } else {
          expect(b.failureReason).toBe("test execution error");
          expect(b.errorMessage).toBe(outcome.message);
          expect(b.failingTests).toEqual([]);
        }
      }),
      { numRuns: 100 },
    );
  });
});
