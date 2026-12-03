// Feature: refactor-fish, Property 30: For any generated set of nested functions, methods, and arrow functions with known per-function construct counts, the Evaluator SHALL compute each of the five Metrics per function such that an outer function's measurement excludes the body of any function nested inside it, and the Target_File's total for each Metric SHALL equal the sum of that Metric across all functions.
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { computeMetrics } from "./metrics.js";

/**
 * **Validates: Requirements 13.1**
 */

type FnKind = "declaration" | "arrow" | "expression" | "method";

interface FnSpec {
  kind: FnKind;
  /** Length of a chain of directly nested `if` statements. */
  nestDepth: number;
  /** Number of sibling, non-nested `if` statements. */
  flatIfs: number;
  /** Number of `||` operators. */
  logicals: number;
  /** Whether nested functions are wrapped in an `if` block of this function. */
  childrenInsideControl: boolean;
  children: FnSpec[];
}

const kindArb = fc.constantFrom<FnKind>("declaration", "arrow", "expression", "method");

const fnTreeArb = fc.letrec<{ fn: FnSpec }>((tie) => ({
  fn: fc.record({
    kind: kindArb,
    nestDepth: fc.integer({ min: 0, max: 3 }),
    flatIfs: fc.integer({ min: 0, max: 3 }),
    logicals: fc.integer({ min: 0, max: 2 }),
    childrenInsideControl: fc.boolean(),
    children: fc.oneof(
      { depthSize: "small", withCrossShrink: true },
      fc.constant([]),
      fc.array(tie("fn"), { minLength: 1, maxLength: 2 }),
    ),
  }),
})).fn;

interface Expected {
  cyclomaticComplexity: number;
  maxNestingDepth: number;
  functionLength: number;
}

/**
 * Emits source lines for `spec` and records the expected own metrics of every
 * function (keyed by its unique name), computed only from the constructs this
 * function contributes itself.
 */
function emit(spec: FnSpec, top: boolean, expected: Map<string, Expected>,
    ids: { next: number }): string[] {
  const name = `f${ids.next++}`;
  const uid = (): number => ids.next++;
  const body: string[] = [];

  for (let i = 0; i < spec.nestDepth; i++) body.push("if (a) {");
  if (spec.nestDepth > 0) body.push(`void ${uid()};`);
  for (let i = 0; i < spec.nestDepth; i++) body.push("}");
  for (let i = 0; i < spec.flatIfs; i++) body.push(`if (a) { void ${uid()}; }`);
  for (let i = 0; i < spec.logicals; i++) body.push(`void (a || ${uid()});`);

  const wrap = spec.childrenInsideControl && spec.children.length > 0;
  if (wrap) body.push("if (a) {");
  for (const child of spec.children) body.push(...emit(child, false, expected, ids));
  if (wrap) body.push("}");
  body.push(`return ${uid()};`);

  let open: string;
  let close: string;
  const kind: FnKind = top && spec.kind === "method" ? "declaration" : spec.kind;
  switch (kind) {
    case "declaration":
      open = `${top ? "export " : ""}function ${name}(a: any) {`;
      close = "}";
      break;
    case "arrow":
      open = `${top ? "export " : ""}const ${name} = (a: any) => {`;
      close = "};";
      break;
    case "expression":
      open = `${top ? "export " : ""}const ${name} = function (a: any) {`;
      close = "};";
      break;
    case "method":
      open = `const o${uid()} = { ${name}(a: any) {`;
      close = "} };";
      break;
  }

  const lines = [open, ...body, close];
  expected.set(name, {
    cyclomaticComplexity: 1 + spec.nestDepth + spec.flatIfs + spec.logicals + (wrap ? 1 : 0),
    maxNestingDepth: Math.max(spec.nestDepth, spec.flatIfs > 0 ? 1 : 0, wrap ? 1 : 0),
    functionLength: lines.length,
  });
  return lines;
}

describe("Property 30: Metrics per-function computation and nesting exclusion", () => {
  it("measures each function on its own constructs and totals are per-function sums", () => {
    fc.assert(
      fc.property(fc.array(fnTreeArb, { minLength: 1, maxLength: 3 }), (roots) => {
        const expected = new Map<string, Expected>();
        const ids = { next: 0 };
        const lines = roots.flatMap((r) => emit(r, true, expected, ids));
        const report = computeMetrics({ sourceText: lines.join("\n") + "\n", filePath: "target.ts" });

        // Every generated function (including nested ones, methods, arrows) is measured once.
        expect(report.functions.map((f) => f.name).sort()).toEqual([...expected.keys()].sort());

        for (const f of report.functions) {
          const exp = expected.get(f.name)!;
          expect({
            cyclomaticComplexity: f.cyclomaticComplexity,
            maxNestingDepth: f.maxNestingDepth,
            functionLength: f.functionLength,
          }).toEqual(exp);
        }

        const sum = (k: keyof Expected): number =>
          report.functions.reduce((acc, f) => acc + f[k], 0);
        expect(report.metrics.cyclomaticComplexity).toBe(sum("cyclomaticComplexity"));
        expect(report.metrics.maxNestingDepth).toBe(sum("maxNestingDepth"));
        expect(report.metrics.functionLength).toBe(sum("functionLength"));
        // All generated statements are unique, so no duplicated code exists.
        expect(report.metrics.duplicatedCode).toBe(0);
      }),
      { numRuns: 100 },
    );
  }, 60_000); // Each run builds a ts-morph project, so 100 runs exceed the 5 s default.
});
