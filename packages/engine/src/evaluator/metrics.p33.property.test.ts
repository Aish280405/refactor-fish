// Feature: refactor-fish, Property 33: For any function generated with a controlled arrangement of nested if/for/for...in/for...of/while/do...while/switch/try constructs, the computed maximum nesting depth SHALL equal the largest number of such constructs enclosing any single statement, and SHALL equal 0 when the function contains none.
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { computeMetrics } from "./metrics.js";

/**
 * **Validates: Requirements 13.5**
 */

type Kind = "if" | "ifElse" | "for" | "forIn" | "forOf" | "while" | "do" | "switch" | "try";

type Stmt =
  | { type: "leaf" }
  | { type: "control"; kind: Kind; body: Stmt[]; alt: Stmt[] };

const KINDS: Kind[] = ["if", "ifElse", "for", "forIn", "forOf", "while", "do", "switch", "try"];

const leafArb: fc.Arbitrary<Stmt> = fc.constant({ type: "leaf" });

/** Statement lists; control bodies are never empty so every construct encloses a statement. */
const { stmts } = fc.letrec<{ stmt: Stmt; stmts: Stmt[]; body: Stmt[] }>((tie) => ({
  stmt: fc.oneof(
    { depthSize: "small", withCrossShrink: true },
    leafArb,
    fc.record({
      type: fc.constant("control" as const),
      kind: fc.constantFrom(...KINDS),
      body: tie("body"),
      alt: tie("body"),
    }),
  ),
  stmts: fc.array(tie("stmt"), { maxLength: 4 }),
  body: fc.array(tie("stmt"), { minLength: 1, maxLength: 3 }),
}));

let counter = 0;

function render(list: Stmt[], indent: string): string {
  return list.map((s) => renderStmt(s, indent)).join("\n");
}

function renderStmt(s: Stmt, indent: string): string {
  if (s.type === "leaf") return `${indent}n++;`;
  const inner = indent + "  ";
  const body = render(s.body, inner);
  const alt = render(s.alt, inner);
  const v = `v${counter++}`;
  switch (s.kind) {
    case "if":
      return `${indent}if (n > 0) {\n${body}\n${indent}}`;
    case "ifElse":
      return `${indent}if (n > 0) {\n${body}\n${indent}} else {\n${alt}\n${indent}}`;
    case "for":
      return `${indent}for (let ${v} = 0; ${v} < 2; ${v}++) {\n${body}\n${indent}}`;
    case "forIn":
      return `${indent}for (const ${v} in xs) {\n${body}\n${indent}}`;
    case "forOf":
      return `${indent}for (const ${v} of xs) {\n${body}\n${indent}}`;
    case "while":
      return `${indent}while (n < 0) {\n${body}\n${indent}}`;
    case "do":
      return `${indent}do {\n${body}\n${indent}} while (n < 0);`;
    case "switch":
      return `${indent}switch (n) {\n${inner}case 1:\n${body}\n${inner}break;\n${indent}}`;
    case "try":
      return `${indent}try {\n${body}\n${indent}} catch (${v}) {\n${alt}\n${indent}}`;
  }
}

/** Largest number of control constructs enclosing any statement in `list`, which sits at `depth`. */
function expectedDepth(list: Stmt[], depth: number): number {
  let max = 0;
  for (const s of list) {
    let d = depth;
    if (s.type === "control") {
      d = expectedDepth(s.body, depth + 1);
      // The else branch of an `if` and the catch block of a `try` are enclosed by that construct.
      if (s.kind === "ifElse" || s.kind === "try") d = Math.max(d, expectedDepth(s.alt, depth + 1));
    }
    max = Math.max(max, d);
  }
  return max;
}

function hasControl(list: Stmt[]): boolean {
  return list.some((s) => s.type === "control");
}

describe("Property 33: maximum nesting depth formula correctness", () => {
  it("equals the deepest count of enclosing control constructs, and 0 with none", () => {
    fc.assert(
      fc.property(stmts, (list) => {
        counter = 0;
        const src =
          "export function f(xs: any) {\n  let n = 0;\n" +
          (list.length > 0 ? render(list, "  ") + "\n" : "") +
          "  return n;\n}\n";
        const report = computeMetrics({ sourceText: src, filePath: "target.ts" });
        expect(report.functions).toHaveLength(1);
        const expected = expectedDepth(list, 0);
        expect(report.functions[0]!.maxNestingDepth).toBe(expected);
        if (!hasControl(list)) expect(report.functions[0]!.maxNestingDepth).toBe(0);
      }),
      { numRuns: 100 },
    );
  }, 300_000); // each run loads a fresh in-memory ts-morph Project
});
