// Feature: refactor-fish, Property 26: For at least 100 generated Positions and each of the five Deterministic_Move kinds (Remove_Unused, Inline_Variable, Guard_Clause, Simplify_Boolean, Extract_Function), applying the same Move to the same Position twice, independently, SHALL yield byte-identical resulting source text both times.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { MoveKind, Position } from "../types.js";
import { DETERMINISTIC_CATALOG } from "./deterministic-move-generator.js";

/** **Validates: Requirements 12.1, 12.3, 24.1** */

const arbName = fc.stringMatching(/^[a-z][a-z0-9]{0,5}$/).map((s) => `n_${s}`);
const arbNum = fc.integer({ min: 0, max: 999 });

const arbSources: Record<MoveKind, fc.Arbitrary<string>> = {
  RemoveUnused: fc
    .record({ fn: arbName, v: arbName, n: arbNum, keyword: fc.constantFrom("const", "let", "var") })
    .map(({ fn, v, n, keyword }) => `${keyword} ${v}_u = ${n};\nexport function ${fn}() { return ${n}; }\n`),
  InlineVariable: fc
    .record({ fn: arbName, v: arbName, a: arbName, k: arbNum })
    .map(
      ({ fn, v, a, k }) =>
        `export function ${fn}(${a}_p: number) {\n  const ${v}_x = ${a}_p * ${k};\n  return ${v}_x;\n}\n`,
    ),
  GuardClause: fc
    .record({ fn: arbName, a: arbName, g: arbName, h: arbName })
    .map(
      ({ fn, a, g, h }) =>
        `declare function ${g}_g(): void;\ndeclare function ${h}_h(): void;\nexport function ${fn}(${a}_c: boolean): void {\n  if (${a}_c) {\n    ${g}_g();\n    ${h}_h();\n  }\n}\n`,
    ),
  SimplifyBoolean: fc
    .record({ fn: arbName, a: arbName, form: fc.constantFrom("eq", "notnot", "ifelse") })
    .map(({ fn, a, form }) => {
      const x = `${a}_b`;
      const body =
        form === "eq"
          ? `return ${x} === true;`
          : form === "notnot"
            ? `if (!!${x}) return 1;\n  return 2;`
            : `if (${x}) { return true; } else { return false; }`;
      return `export function ${fn}(${x}: boolean) {\n  ${body}\n}\n`;
    }),
  ExtractFunction: fc
    .record({ fn: arbName, s: arbName, a: arbName, b: arbName, k: fc.array(arbNum, { minLength: 3, maxLength: 3 }) })
    .map(
      ({ fn, s, a, b, k }) =>
        `function ${fn}(${s}_s: number, ${a}_a: number, ${b}_b: number) {\n` +
        `  ${s}_s = ${s}_s + ${a}_a;\n  ${s}_s = ${s}_s + ${b}_b;\n  ${s}_s = ${s}_s * ${k[0]};\n` +
        `  ${s}_s = ${s}_s - ${k[1]};\n  ${s}_s = ${s}_s + ${k[2]};\n  console.log(${s}_s);\n}\n`,
    ),
};

describe("Property 26: Deterministic_Move double-apply stability", () => {
  for (const entry of DETERMINISTIC_CATALOG) {
    it(`${entry.kind}: applying the same move twice yields byte-identical source`, () => {
      fc.assert(
        fc.property(arbSources[entry.kind], (sourceText) => {
          const position: Position = { sourceText, filePath: "target.ts" };
          const first = entry.generate(position);
          const second = entry.generate(position);
          expect(first.length).toBeGreaterThan(0);
          expect(second.length).toBe(first.length);
          first.forEach((c, i) => {
            const r1 = c.apply(position);
            const r2 = second[i]!.apply(position);
            const r3 = c.apply(position);
            expect(r1.ok).toBe(r2.ok);
            expect(r1.ok).toBe(r3.ok);
            expect(r1.resultingSource).toBe(r2.resultingSource);
            expect(r1.resultingSource).toBe(r3.resultingSource);
            expect(position.sourceText).toBe(sourceText);
          });
        }),
        { numRuns: 100 },
      );
    }, 300_000);
  }
});
