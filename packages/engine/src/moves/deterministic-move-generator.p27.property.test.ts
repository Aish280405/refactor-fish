// Feature: refactor-fish, Property 27: For any Position, invoking the Move_Generator on it at least 100 times SHALL return the candidate list in the same order every time.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Candidate, Position } from "../types.js";
import { DeterministicMoveGenerator } from "./deterministic-move-generator.js";

/**
 * **Validates: Requirements 12.2**
 *
 * Positions are assembled from snippets that trigger the different
 * sub-generators (unused code, inline variable, guard clause, boolean
 * simplification, extract function), in arbitrary combination and order.
 */

const SNIPPETS: string[] = [
  `function unusedA(): number {\n  const dead = 1;\n  return 2;\n}`,
  `function inl(a: number): number {\n  const t = a + 1;\n  return t * 2;\n}`,
  `function guard(a: number): number {\n  if (a > 0) {\n    const b = a * 2;\n    console.log(b);\n    return b;\n  }\n  return 0;\n}`,
  `function bool(a: boolean): boolean {\n  return a === true ? true : false;\n}`,
  `function bigBlock(p0: number): void {\n  let acc = p0;\n  acc = acc + 1;\n  acc = acc * 2;\n  acc = acc - 1;\n  acc = acc + 3;\n  console.log(acc);\n}`,
  `import { x } from "./x";\nconst unusedTop = 5;`,
  `export const value = 42;`,
];

const arbSource = fc
  .array(fc.constantFrom(...SNIPPETS), { minLength: 0, maxLength: 5 })
  .map((parts) => parts.map((p, i) => p.replace(/\b(unusedA|inl|guard|bool|bigBlock)\b/, `$1${i}`)).join("\n\n") + "\n");

function signature(cands: Candidate[], position: Position): string[] {
  return cands.map((c) => {
    const res = c.apply(position);
    return JSON.stringify([c.move, c.displayName, c.describe(), res.ok, res.resultingSource ?? null]);
  });
}

describe("Property 27: Move_Generator order stability", () => {
  it(
    "returns the same candidate order across at least 100 invocations per Position",
    () => {
      fc.assert(
        fc.property(arbSource, (source) => {
          const position: Position = { sourceText: source, filePath: "target.ts" };
          const gen = new DeterministicMoveGenerator();
          const baseline = signature(gen.generateSync(position), position);
          for (let i = 0; i < 100; i++) {
            const cands = gen.generateSync(position);
            expect(cands.map((c) => `${c.move}|${c.displayName}|${c.describe()}`)).toEqual(
              baseline.map((s) => {
                const [m, d, desc] = JSON.parse(s);
                return `${m}|${d}|${desc}`;
              }),
            );
          }
          // Full signature (including apply results) is stable too.
          expect(signature(gen.generateSync(position), position)).toEqual(baseline);
        }),
        { numRuns: 5 },
      );
    },
    300_000,
  );
});
