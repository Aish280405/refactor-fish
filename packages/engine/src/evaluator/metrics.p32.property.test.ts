// Feature: refactor-fish, Property 32: For any function generated with a controlled count of `if` statements, loops, non-default `case` clauses, `catch` clauses, ternaries, and `&&`/`||`/`??` operators, the computed cyclomatic complexity SHALL equal 1 plus the sum of those counts.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { computeMetrics } from "./metrics.js";

/**
 * Generated code carries its expected counts. `own` is the number of decision
 * constructs belonging to the enclosing function; `nested` is the summed
 * complexity of any nested arrow functions (measured separately, Requirement 13.1).
 * Non-counted noise is mixed in: `default` clauses, `switch` itself, `finally`,
 * `else`, `+`/`===` operators, and logical assignments (`&&=`, `||=`, `??=`).
 */
interface Gen {
  text: string;
  own: number;
  nested: number;
}

const leaf = fc.constantFrom("a", "b", "c", "x", "1");

const { expr } = fc.letrec<{ expr: Gen }>((tie) => ({
  expr: fc.oneof(
    { depthSize: "small", withCrossShrink: true },
    leaf.map((t) => ({ text: t, own: 0, nested: 0 })),
    fc.tuple(tie("expr"), tie("expr"), tie("expr")).map(([p, q, r]) => ({
      text: `(${p.text} ? ${q.text} : ${r.text})`,
      own: 1 + p.own + q.own + r.own,
      nested: 0,
    })),
    fc.tuple(fc.constantFrom("&&", "||", "??", "+", "==="), tie("expr"), tie("expr")).map(([op, l, r]) => ({
      text: `(${l.text} ${op} ${r.text})`,
      own: (op === "+" || op === "===" ? 0 : 1) + l.own + r.own,
      nested: 0,
    })),
  ),
}));

const concat = (items: Gen[], sep = "\n"): Gen => ({
  text: items.map((g) => g.text).join(sep),
  own: items.reduce((n, g) => n + g.own, 0),
  nested: items.reduce((n, g) => n + g.nested, 0),
});

const { stmt } = fc.letrec<{ stmt: Gen; block: Gen }>((tie) => {
  const block = fc.array(tie("stmt"), { maxLength: 3 }).map((s) => concat(s));
  return {
    block,
    stmt: fc.oneof(
      { depthSize: "small", withCrossShrink: true },
      expr.map((e) => ({ ...e, text: `x = ${e.text};` })),
      fc.tuple(fc.constantFrom("&&=", "||=", "??="), expr).map(([op, e]) => ({ ...e, text: `x ${op} ${e.text};` })),
      fc.tuple(expr, block, fc.option(block)).map(([c, t, e]) => ({
        text: `if (${c.text}) {\n${t.text}\n}${e ? ` else {\n${e.text}\n}` : ""}`,
        own: 1 + c.own + t.own + (e?.own ?? 0),
        nested: c.nested + t.nested + (e?.nested ?? 0),
      })),
      fc.tuple(fc.constantFrom("for", "forIn", "forOf", "while", "do"), expr, block).map(([k, c, b]) => {
        const head = {
          for: `for (let i = 0; ${c.text}; i++) {\n${b.text}\n}`,
          forIn: `for (const k in ${c.text}) {\n${b.text}\n}`,
          forOf: `for (const v of ${c.text}) {\n${b.text}\n}`,
          while: `while (${c.text}) {\n${b.text}\n}`,
          do: `do {\n${b.text}\n} while (${c.text});`,
        }[k];
        return { text: head, own: 1 + c.own + b.own, nested: c.nested + b.nested };
      }),
      fc.tuple(expr, fc.array(block, { maxLength: 3 }), fc.option(block)).map(([d, cases, def]) => {
        const clauses = cases.map((b, i) => `case ${i}: {\n${b.text}\nbreak;\n}`);
        if (def) clauses.push(`default: {\n${def.text}\n}`);
        const parts = [d, ...cases, ...(def ? [def] : [])];
        return {
          text: `switch (${d.text}) {\n${clauses.join("\n")}\n}`,
          own: cases.length + concat(parts).own,
          nested: concat(parts).nested,
        };
      }),
      fc.tuple(block, fc.option(block), fc.option(block)).map(([t, c, f]) => {
        const catchPart = c ?? (f ? null : { text: "", own: 0, nested: 0 });
        const parts = [t, ...(catchPart ? [catchPart] : []), ...(f ? [f] : [])];
        return {
          text: `try {\n${t.text}\n}${catchPart ? ` catch {\n${catchPart.text}\n}` : ""}${f ? ` finally {\n${f.text}\n}` : ""}`,
          own: (catchPart ? 1 : 0) + concat(parts).own,
          nested: concat(parts).nested,
        };
      }),
      // Nested arrow: its decisions belong to it, not the enclosing function.
      block.map((b) => ({
        text: `const g = () => {\n${b.text}\n};`,
        own: 0,
        nested: 1 + b.own + b.nested,
      })),
    ),
  };
});

type FnKind = "declaration" | "arrow" | "method";

function render(kind: FnKind, body: string): string {
  const inner = `let x: any = 0;\n${body}\nreturn x;`;
  const sig = "(a: any, b: any, c: any)";
  switch (kind) {
    case "declaration":
      return `export function target${sig} {\n${inner}\n}\n`;
    case "arrow":
      return `export const target = ${sig} => {\n${inner}\n};\n`;
    case "method":
      return `export class Holder {\ntarget${sig} {\n${inner}\n}\n}\n`;
  }
}

describe("Property 32: Cyclomatic complexity formula correctness", () => {
  /** **Validates: Requirements 13.4** */
  it("equals 1 plus the number of decision constructs in the function", () => {
    fc.assert(
      fc.property(
        fc.constantFrom<FnKind>("declaration", "arrow", "method"),
        fc.array(stmt, { maxLength: 6 }),
        (kind, stmts) => {
          const body = concat(stmts);
          const sourceText = render(kind, body.text);
          const report = computeMetrics({ sourceText, filePath: "target.ts" });
          const target = report.functions[0]!;
          expect(target.name, sourceText).toBe("target");
          expect(target.cyclomaticComplexity, sourceText).toBe(1 + body.own);
          expect(report.metrics.cyclomaticComplexity, sourceText).toBe(1 + body.own + body.nested);
        },
      ),
      { numRuns: 100 },
    );
  }, 300_000);
});
