// Feature: refactor-fish, Property 28: Comment preservation across Moves
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import type { Position } from "./types.js";
import { DeterministicMoveGenerator } from "./moves/deterministic-move-generator.js";

/**
 * For any Position containing comments attached to retained statements in
 * varying positions (leading, trailing, inline) and any Move applicable to it,
 * applying the Move SHALL preserve each such comment's text, its position
 * relative to its statement, and its order relative to other comments.
 *
 * Each retained statement is a unique call `mark_i(...)`. Comments are attached
 * to it as a leading line comment, a trailing line comment, or an inline block
 * comment. Unused / single-use declarations around them make Moves applicable.
 *
 * **Validates: Requirements 12.4**
 */

type Kind = "leading" | "trailing" | "inline";

interface Marker {
  kind: Kind;
  word: string;
}

const markerArb: fc.Arbitrary<Marker> = fc.record({
  kind: fc.constantFrom<Kind>("leading", "trailing", "inline"),
  word: fc.stringMatching(/^[a-z]{1,8}$/),
});

const caseArb = fc.record({
  markers: fc.array(markerArb, { minLength: 1, maxLength: 5 }),
  deadAt: fc.nat({ max: 5 }),
  tmpAt: fc.nat({ max: 5 }),
});

const text = (i: number, m: Marker) => `c${i} ${m.word}`;

function render(markers: Marker[], deadAt: number, tmpAt: number): string {
  // One entry per statement, so declarations are never inserted between a
  // leading comment and the statement it is attached to.
  const stmts: string[] = markers.map((m, i) => {
    const t = text(i, m);
    if (m.kind === "leading") return `  // ${t}\n  mark_${i}();`;
    if (m.kind === "trailing") return `  mark_${i}(); // ${t}`;
    return `  mark_${i}(/* ${t} */);`;
  });
  stmts.splice(Math.min(deadAt, stmts.length), 0, "  const dead = 1;");
  stmts.splice(Math.min(tmpAt, stmts.length), 0, "  const tmp = a + 2;");
  const lines = stmts;
  return `export function f(a: number) {\n${lines.join("\n")}\n  return tmp;\n}\n`;
}

function commentSites(source: string, markers: Marker[]): string[] {
  const issues: string[] = [];
  let last = -1;
  markers.forEach((m, i) => {
    const t = text(i, m);
    const comment = m.kind === "inline" ? `/* ${t} */` : `// ${t}`;
    const at = source.indexOf(comment);
    if (at < 0) {
      issues.push(`missing comment "${comment}"`);
      return;
    }
    if (source.indexOf(comment, at + 1) >= 0) issues.push(`duplicated comment "${comment}"`);
    if (at < last) issues.push(`comment "${comment}" out of order`);
    last = at;
    const rel =
      m.kind === "leading"
        ? new RegExp(`// ${t}\\s*\\n\\s*mark_${i}\\(\\)`)
        : m.kind === "trailing"
          ? new RegExp(`mark_${i}\\(\\); // ${t}`)
          : new RegExp(`mark_${i}\\(/\\* ${t} \\*/\\)`);
    if (!rel.test(source)) issues.push(`comment "${comment}" moved relative to mark_${i}`);
  });
  return issues;
}

describe("Property 28: Comment preservation across Moves", () => {
  it("every Move keeps comments on retained statements with text, placement, and order", () => {
    const generator = new DeterministicMoveGenerator();
    fc.assert(
      fc.property(caseArb, ({ markers, deadAt, tmpAt }) => {
        const source = render(markers, deadAt, tmpAt);
        // Skip layouts where `tmp` would be used before it is declared.
        fc.pre(source.indexOf("const tmp") < source.indexOf("return tmp"));
        const position: Position = { sourceText: source, filePath: "target.ts" };
        const candidates = generator.generateSync(position);
        expect(candidates.length, `no candidates for:\n${source}`).toBeGreaterThan(0);
        for (const candidate of candidates) {
          const result = candidate.apply(position);
          if (!result.ok) continue;
          const out = result.resultingSource!;
          expect(commentSites(out, markers), `${candidate.describe()}\nbefore:\n${source}\nafter:\n${out}`).toEqual([]);
        }
      }),
      { numRuns: 100 },
    );
  }, 300_000);
});
