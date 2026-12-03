// Feature: refactor-fish, Property 36: For any Position, the Evaluator's unused-code count SHALL equal the number of declarations the Move_Generator's Remove_Unused classifier (Property 6) marks as neither exported nor referenced outside their own body.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { AstEditor } from "../ast-editor.js";
import { findUnusedDeclarations } from "../moves/unused-classifier.js";
import { computeMetrics } from "./metrics.js";

/**
 * Generated Positions mix imports, top-level variables and functions, and
 * local variables inside an exported host function. Each declaration is
 * marked referenced-elsewhere, exported, or neither, so the expected unused
 * count is known independently of the classifier. The classifier skips
 * destructuring, for-loop variables, `declare`, and overloads, so none are
 * generated.
 */

type Status = "referenced" | "exported" | "neither";
const arbStatus: fc.Arbitrary<Status> = fc.constantFrom("referenced", "exported", "neither");
/** Locals cannot be exported. */
const arbLocalStatus: fc.Arbitrary<Status> = fc.constantFrom("referenced", "neither");

const arbImport = fc.record({
  defaultImport: fc.option(arbStatus, { nil: null }),
  namespaceImport: fc.option(arbStatus, { nil: null }),
  named: fc.array(fc.record({ status: arbStatus, alias: fc.boolean() }), { maxLength: 3 }),
}).filter((i) => i.defaultImport !== null || i.namespaceImport !== null || i.named.length > 0)
  // A namespace import cannot be combined with named imports in one declaration.
  .filter((i) => i.namespaceImport === null || i.named.length === 0);

const arbBodyDecl = fc.oneof(
  fc.record({
    type: fc.constant("variable" as const),
    status: arbStatus,
    keyword: fc.constantFrom("const", "let", "var"),
    viaSpecifier: fc.boolean(),
    selfReference: fc.boolean(),
  }),
  fc.record({
    type: fc.constant("function" as const),
    status: arbStatus,
    keyword: fc.constant(""),
    viaSpecifier: fc.boolean(),
    selfReference: fc.boolean(),
  }),
);

interface Generated {
  source: string;
  expectedUnused: number;
}

const arbPosition: fc.Arbitrary<Generated> = fc
  .record({
    imports: fc.array(arbImport, { maxLength: 3 }),
    body: fc.array(arbBodyDecl, { maxLength: 6 }),
    locals: fc.array(arbLocalStatus, { maxLength: 3 }),
  })
  .map(({ imports, body, locals }) => {
    const lines: string[] = [];
    const referenced: string[] = [];
    const exportSpecifiers: string[] = [];
    let expectedUnused = 0;
    let n = 0;

    const track = (name: string, status: Status, viaSpecifier: boolean) => {
      if (status === "neither") expectedUnused++;
      if (status === "referenced") referenced.push(name);
      if (status === "exported" && viaSpecifier) exportSpecifiers.push(name);
    };

    imports.forEach((imp, i) => {
      const parts: string[] = [];
      if (imp.defaultImport) {
        const name = `def${n++}`;
        parts.push(name);
        track(name, imp.defaultImport, true);
      }
      if (imp.namespaceImport) {
        const name = `ns${n++}`;
        parts.push(`* as ${name}`);
        track(name, imp.namespaceImport, true);
      }
      if (imp.named.length > 0) {
        const specs = imp.named.map((s) => {
          const local = `imp${n++}`;
          track(local, s.status, true);
          return s.alias ? `orig${local} as ${local}` : local;
        });
        parts.push(`{ ${specs.join(", ")} }`);
      }
      lines.push(`import ${parts.join(", ")} from "mod${i}";`);
    });

    for (const d of body) {
      const viaSpec = d.status === "exported" && d.viaSpecifier;
      const prefix = d.status === "exported" && !viaSpec ? "export " : "";
      if (d.type === "variable") {
        const name = `v${n++}`;
        // A reference inside the declarator's own initializer is inside its body.
        const init = d.selfReference ? `() => ${name}` : `${n}`;
        lines.push(`${prefix}${d.keyword} ${name} = ${init};`);
        track(name, d.status, viaSpec);
      } else {
        const name = `f${n++}`;
        const ret = d.selfReference ? name : `${n}`;
        lines.push(`${prefix}function ${name}() { return ${ret}; }`);
        track(name, d.status, viaSpec);
      }
    }

    // Local variables: "referenced" ones are returned by the host, outside their own declarator.
    const hostLines = ["export function host() {"];
    const usedLocals: string[] = [];
    for (const status of locals) {
      const name = `l${n++}`;
      hostLines.push(`  const ${name} = ${n};`);
      if (status === "neither") expectedUnused++;
      else usedLocals.push(name);
    }
    hostLines.push(`  return [${usedLocals.join(", ")}];`, "}");
    lines.push(...hostLines);

    if (exportSpecifiers.length > 0) lines.push(`export { ${exportSpecifiers.join(", ")} };`);
    // The sink is exported, so it is never counted itself.
    lines.push(`export function sink() { return [${referenced.join(", ")}]; }`, "");

    return { source: lines.join("\n"), expectedUnused };
  });

describe("Property 36: Unused code count matches declaration classification", () => {
  /** **Validates: Requirements 13.8** */
  it("counts exactly the declarations classified as neither exported nor referenced", () => {
    fc.assert(
      fc.property(arbPosition, ({ source, expectedUnused }) => {
        const position = { sourceText: source, filePath: "target.ts" };
        const { unusedCode } = computeMetrics(position).metrics;
        const classified = findUnusedDeclarations(AstEditor.load(position).getSourceFile());

        expect(unusedCode).toBe(classified.length);
        expect(unusedCode).toBe(expectedUnused);
      }),
      { numRuns: 100 },
    );
  }, 600_000); // each run builds two in-memory ts-morph Projects
});
