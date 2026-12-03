// Feature: refactor-fish, Property 29: Failed apply never mutates the input Position
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { safeApply } from "./ast-editor.js";
import { DeterministicMoveGenerator } from "./moves/deterministic-move-generator.js";
import type { Candidate, Position } from "./types.js";

/**
 * Property 29: For any Move and any Position on which that Move's apply() reports ok: false,
 * the input Position's source text is unchanged and an error describing the reason is returned.
 *
 * **Validates: Requirements 4.5, 8.6, 12.5**
 */

const sources = fc.oneof(
  fc.constantFrom(
    "const unused = 1;\nexport function f(a: number) { return a + 1; }\n",
    "export function g(x: boolean) { if (x) { return 1; } else { return 2; } }\n",
    "function h() { const t = 2; return t * t; }\nexport { h };\n",
    "export const v = (a: boolean) => (a === true ? true : false);\n",
  ),
  fc.string({ maxLength: 60 }),
);

function frozenPosition(sourceText: string): Position {
  return Object.freeze({ sourceText, filePath: "target.ts" }) as Position;
}

const forcedFailures: { name: string; edit: (src: string) => (unit: { getSourceFile(): import("ts-morph").SourceFile }) => void }[] = [
  {
    name: "edit throws",
    edit: () => () => {
      throw new Error("boom");
    },
  },
  {
    name: "edit produces unparseable source",
    edit: () => (unit) => {
      unit.getSourceFile().replaceWithText("function ( {{{ ;;; )))");
    },
  },
];

describe("Property 29: Failed apply never mutates the input Position", () => {
  it("safeApply failure leaves the Position unchanged and reports a reason", () => {
    fc.assert(
      fc.property(sources, fc.constantFrom(...forcedFailures), (src, failure) => {
        const position = frozenPosition(src);
        const result = safeApply(position, failure.edit(src));
        expect(result.ok).toBe(false);
        expect(result.error?.reason).toBeTruthy();
        expect(position.sourceText).toBe(src);
        expect(position.filePath).toBe("target.ts");
      }),
      { numRuns: 100 },
    );
  }, 30_000);

  it("any generated candidate that reports ok: false leaves the Position unchanged", () => {
    fc.assert(
      fc.property(sources, (src) => {
        const position = frozenPosition(src);
        const gen = new DeterministicMoveGenerator();
        for (const c of gen.generateSync(position)) {
          const result = c.apply(position);
          if (!result.ok) expect(result.error?.reason).toBeTruthy();
          expect(position.sourceText).toBe(src);
        }
      }),
      { numRuns: 30 },
    );
  }, 60_000);

  it("a Move whose apply() throws is reported as ok: false with the Position unchanged", () => {
    fc.assert(
      fc.property(sources, (src) => {
        const position = frozenPosition(src);
        const throwing: Candidate = {
          move: "RemoveUnused",
          displayName: "x",
          describe: () => "x",
          apply: () => {
            throw new Error("forced");
          },
        };
        const gen = new DeterministicMoveGenerator([{ kind: "RemoveUnused", generate: () => [throwing] }]);
        const [candidate] = gen.generateSync(position);
        const result = candidate.apply(position);
        expect(result.ok).toBe(false);
        expect(result.error?.reason).toContain("forced");
        expect(position.sourceText).toBe(src);
      }),
      { numRuns: 100 },
    );
  });
});
