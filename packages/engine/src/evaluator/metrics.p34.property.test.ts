// Feature: refactor-fish, Property 34: Function length formula correctness
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { computeMetrics } from "./metrics.js";

/**
 * **Validates: Requirements 13.6**
 *
 * For any function spanning a controlled range of source lines, the computed
 * function length SHALL equal (lastLine - firstLine + 1).
 */

type Kind = "declaration" | "arrow" | "expression" | "method";

interface FnSpec {
  kind: Kind;
  /** Lines (blank or comment) placed before the function. */
  leading: ("blank" | "comment")[];
  /** Number of statement lines between the opening and closing lines. */
  bodyLines: number;
}

const fnSpecArb: fc.Arbitrary<FnSpec> = fc.record({
  kind: fc.constantFrom<Kind>("declaration", "arrow", "expression", "method"),
  leading: fc.array(fc.constantFrom<"blank" | "comment">("blank", "comment"), { maxLength: 3 }),
  bodyLines: fc.integer({ min: 0, max: 12 }),
});

/** Builds the source for one function plus the expected [start, end] lines (relative, 0-based). */
function render(spec: FnSpec, index: number): { lines: string[]; startOffset: number; endOffset: number } {
  const lines: string[] = spec.leading.map((l) => (l === "blank" ? "" : `// note ${index}`));
  const body = Array.from({ length: spec.bodyLines }, (_, j) => `  const v${j} = ${j};`);
  const name = `f${index}`;
  let open: string;
  let close: string;
  switch (spec.kind) {
    case "declaration":
      open = `export function ${name}() {`;
      close = "}";
      break;
    case "arrow":
      open = `export const ${name} = () => {`;
      close = "};";
      break;
    case "expression":
      open = `export const ${name} = function () {`;
      close = "};";
      break;
    case "method":
      // The class line precedes the method; the method spans open..close.
      lines.push(`export class C${index} {`);
      open = `  ${name}() {`;
      close = "  }";
      break;
  }
  const startOffset = lines.length;
  lines.push(open, ...body, close);
  const endOffset = lines.length - 1;
  if (spec.kind === "method") lines.push("}");
  return { lines, startOffset, endOffset };
}

describe("Property 34: Function length formula correctness", () => {
  it("function length equals lastLine - firstLine + 1 for every function", () => {
    fc.assert(
      fc.property(fc.array(fnSpecArb, { minLength: 1, maxLength: 5 }), (specs) => {
        const all: string[] = [];
        const expected: { name: string; start: number; end: number }[] = [];
        specs.forEach((spec, i) => {
          const { lines, startOffset, endOffset } = render(spec, i);
          const base = all.length;
          all.push(...lines);
          expected.push({ name: `f${i}`, start: base + startOffset + 1, end: base + endOffset + 1 });
        });
        const report = computeMetrics({ sourceText: all.join("\n") + "\n", filePath: "target.ts" });

        expect(report.functions).toHaveLength(specs.length);
        report.functions.forEach((fn, i) => {
          const exp = expected[i]!;
          expect(fn.name).toBe(exp.name);
          expect(fn.startLine).toBe(exp.start);
          expect(fn.endLine).toBe(exp.end);
          expect(fn.functionLength).toBe(exp.end - exp.start + 1);
          expect(fn.functionLength).toBe(specs[i]!.bodyLines + 2);
        });
        const total = report.functions.reduce((a, f) => a + f.functionLength, 0);
        expect(report.metrics.functionLength).toBe(total);
      }),
      { numRuns: 100 },
    );
  }, 300_000); // each run loads a fresh in-memory ts-morph Project
});
