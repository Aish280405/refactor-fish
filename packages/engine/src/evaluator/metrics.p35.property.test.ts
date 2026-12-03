// Feature: refactor-fish, Property 35: For any Target_File constructed with a controlled number of occurrences of a whitespace-normalized-identical block of at least 3 consecutive statements, placed without overlap, the computed duplicated-code count SHALL equal the total number of statements across every occurrence after the first.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { computeMetrics } from "./metrics.js";

/**
 * **Validates: Requirements 13.7**
 *
 * Construction: a block of k >= 3 pairwise-distinct statements is placed n >= 1
 * times, separated by 0..2 filler statements. Every filler is unique in the
 * file, so no window containing a filler can repeat. Each occurrence of the
 * block is rendered with different whitespace (always at least one whitespace
 * character where the template has a space), so occurrences are identical only
 * after whitespace normalization. Expected count: (n - 1) * k.
 */

type Ws = () => string;

/** A statement template; `ws` yields a random non-empty whitespace run. */
type Template = (k: number, ws: Ws) => string;

const TEMPLATES: Template[] = [
  (k, ws) => `sink(a${ws()}+${ws()}${k});`,
  (k, ws) => `if${ws()}(a${ws()}>${ws()}${k})${ws()}{${ws()}sink(${k});${ws()}}`,
  (k, ws) => `a${ws()}=${ws()}a${ws()}*${ws()}${k};`,
];

const WS_CHOICES = [" ", "  ", "\t", "\n  ", " \n\t "];
const SEP_CHOICES = ["\n", "\n\n", " ", "\n    "];

interface Scenario {
  block: { template: number; k: number }[];
  occurrences: number;
  fillersBetween: number[];
  wrapInFunction: boolean;
  wsSeeds: number[];
}

const scenarioArb: fc.Arbitrary<Scenario> = fc
  .record({
    blockTemplates: fc.array(fc.nat({ max: TEMPLATES.length - 1 }), { minLength: 3, maxLength: 6 }),
    occurrences: fc.integer({ min: 1, max: 5 }),
    wrapInFunction: fc.boolean(),
    wsSeeds: fc.array(fc.nat({ max: 1000 }), { minLength: 64, maxLength: 64 }),
  })
  .chain((r) =>
    fc
      .array(fc.integer({ min: 0, max: 2 }), {
        minLength: r.occurrences + 1,
        maxLength: r.occurrences + 1,
      })
      .map((fillersBetween) => ({
        // Distinct constants (index-based) keep block statements pairwise distinct.
        block: r.blockTemplates.map((template, i) => ({ template, k: i + 1 })),
        occurrences: r.occurrences,
        fillersBetween,
        wrapInFunction: r.wrapInFunction,
        wsSeeds: r.wsSeeds,
      })),
  );

function render(s: Scenario): string {
  let cursor = 0;
  const pick = <T>(choices: T[]): T => choices[s.wsSeeds[cursor++ % s.wsSeeds.length]! % choices.length]!;
  const ws: Ws = () => pick(WS_CHOICES);
  let fillerId = 0;
  const filler = (): string => `sink(${100000 + fillerId++});`;

  const stmts: string[] = [];
  const pushFillers = (count: number): void => {
    for (let i = 0; i < count; i++) stmts.push(filler());
  };
  pushFillers(s.fillersBetween[0]!);
  for (let o = 0; o < s.occurrences; o++) {
    const occurrence = s.block
      .map(({ template, k }) => TEMPLATES[template]!(k, ws))
      .reduce((acc, stmt) => acc + pick(SEP_CHOICES) + stmt);
    stmts.push(occurrence);
    pushFillers(s.fillersBetween[o + 1]!);
  }

  const body = stmts.join("\n");
  const header = "declare function sink(x: number): void;\nlet a = 0;\n";
  return s.wrapInFunction
    ? `${header}export function host() {\n${body}\n}\n`
    : `${header}${body}\n`;
}

describe("Property 35: Duplicated code formula correctness", () => {
  it("counts the statements of every occurrence after the first", () => {
    fc.assert(
      fc.property(scenarioArb, (s) => {
        const src = render(s);
        const report = computeMetrics({ sourceText: src, filePath: "target.ts" });
        expect(report.metrics.duplicatedCode).toBe((s.occurrences - 1) * s.block.length);
      }),
      { numRuns: 100 },
    );
    // Each run builds a ts-morph project, so 100 runs take well over the default 5 s.
  }, 120_000);
});
