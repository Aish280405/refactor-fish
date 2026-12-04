// Feature: refactor-fish, Property 38: For any Position, evaluating it repeatedly SHALL return an identical Score every time, regardless of call count, order, or elapsed time between calls.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { contentHash, type Position } from "../types.js";
import { evaluate, type NotEvaluable, type ScoredPosition } from "./score.js";

/**
 * Generated Positions are small TypeScript files whose functions vary in
 * branching, nesting, length, duplication, and unused locals, so the
 * evaluated Metrics differ between Positions. Each run builds a pool of
 * Positions and then evaluates them in a random interleaved order, building
 * a fresh Position object on every call. All results for one Content_Hash
 * must be deeply equal.
 */

const arbStatement: fc.Arbitrary<string> = fc.letrec<{ stmt: string }>((tie) => ({
  stmt: fc.oneof(
    { depthSize: "small", withCrossShrink: true },
    fc.constantFrom("x = x + 1;", "x = x * 2;", "console.log(x);", "const unused = 3;"),
    tie("stmt").map((s) => `if (x > 1) { ${s} }`),
    fc.tuple(tie("stmt"), tie("stmt")).map(([a, b]) => `if (x && y) { ${a} } else { ${b} }`),
    tie("stmt").map((s) => `for (let i = 0; i < 3; i++) { ${s} }`),
    tie("stmt").map((s) => `while (x < 10 || y) { ${s} }`),
  ),
})).stmt;

const arbFunction = fc.array(arbStatement, { minLength: 1, maxLength: 4 }).map((stmts) => stmts.map((s) => `  ${s}`));

const arbSource: fc.Arbitrary<string> = fc
  .array(arbFunction, { minLength: 1, maxLength: 3 })
  .chain((fns) =>
    // Optionally duplicate an earlier function body to exercise duplicated-code detection.
    fc.option(fc.nat({ max: fns.length - 1 }), { nil: undefined }).map((dup) => {
      const bodies = dup === undefined ? fns : [...fns, fns[dup]];
      return (
        bodies
          .map((body, i) => [`export function f${i}(x: number, y: boolean) {`, ...body, "  return x;", "}"].join("\n"))
          .join("\n\n") + "\n"
      );
    }),
  );

/** Mostly passed, so most runs compute Metrics; occasionally absent (not evaluable). */
const arbOutcome: fc.Arbitrary<{ kind: "passed" } | undefined> = fc.oneof(
  { arbitrary: fc.constant({ kind: "passed" as const }), weight: 4 },
  { arbitrary: fc.constant(undefined), weight: 1 },
);

describe("Property 38: Evaluation determinism", () => {
  /** **Validates: Requirements 13.10** */
  it("returns an identical Score for the same Content_Hash on every call", () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(arbSource, { minLength: 1, maxLength: 3 }),
        fc.array(fc.nat(), { minLength: 2, maxLength: 6 }),
        arbOutcome,
        (sources, order, outcome) => {
          // Each Position is evaluated at least twice: once up front, then in a random interleaving, then once more.
          const all = sources.map((_, i) => i);
          const calls = [...all, ...order.map((n) => n % sources.length), ...all.reverse()];
          const seen = new Map<string, ScoredPosition | NotEvaluable>();

          for (const index of calls) {
            // A fresh object with the same text: identity must not matter, only content.
            const position: Position = { sourceText: `${sources[index]}`, filePath: "target.ts" };
            const result = evaluate(position, outcome === undefined ? undefined : { ...outcome });
            const hash = contentHash(position.sourceText);
            const first = seen.get(hash);
            if (first === undefined) seen.set(hash, result);
            else expect(result).toEqual(first);
          }

          expect(seen.size).toBe(sources.length);
        },
      ),
      { numRuns: 100 },
    );
  }, 600_000); // each evaluate call builds an in-memory ts-morph Project
});
