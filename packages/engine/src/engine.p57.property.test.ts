// Feature: refactor-fish, Property 57: No writes outside the designated temp area during Search
import fc from "fast-check";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Engine } from "./engine.js";
import type { TestRunner } from "./test-runner.js";
import { FakeTestRunner } from "../test-utils/index.js";

/**
 * Property 57: For any Target_File and any Search, the Engine performs no writes to the
 * user's files. Test_Runner is faked (it owns the temp area), so any change to the project
 * tree after `analyze` would be a write outside the temp area.
 *
 * **Validates: Requirements 21.1, 25.3**
 */

async function snapshotTree(dir: string, out: Record<string, string> = {}): Promise<Record<string, string>> {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) await snapshotTree(p, out);
    else out[p] = await readFile(p, "utf8");
  }
  if (entries.length === 0) out[dir + path.sep] = "";
  return out;
}

const sourceArb = fc
  .array(
    fc.constantFrom(
      "const unused = 1;",
      "export function a(x: number) {\n  if (x > 0) {\n    if (x > 1) {\n      return x * 2;\n    }\n  }\n  return 0;\n}",
      "export function b(x: number) {\n  const y = x + 1;\n  const z = x + 1;\n  return y + z;\n}",
      "export const c = 3;",
      "function helper() { return 1; }",
    ),
    { minLength: 1, maxLength: 2 },
  )
  .map((parts) => parts.join("\n") + "\n");

describe("Engine.analyze", () => {
  let root: string;
  let target: string;
  let testFile: string;

  beforeAll(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "rf-p57-"));
    target = path.join(root, "target.ts");
    testFile = path.join(root, "target.test.ts");
    await writeFile(path.join(root, "package.json"), '{"name":"p57"}\n');
    await writeFile(testFile, 'import { it } from "vitest";\nimport "./target";\nit("x", () => {});\n');
  });

  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("Property 57: leaves every user file unchanged and creates no files", async () => {
    await fc.assert(
      fc.asyncProperty(
        sourceArb,
        fc.constant(3 as const),
        fc.integer({ min: 1, max: 2 }),
        async (source, searchDepth, beamWidth) => {
          await writeFile(target, source);
          const before = await snapshotTree(root);
          const fake = new FakeTestRunner();
          const engine = new Engine({
            projectRoot: root,
            createTestRunner: () => fake as unknown as TestRunner,
          });

          const result = await engine.analyze({ targetFilePath: target, searchDepth, beamWidth });

          const after = await snapshotTree(root);
          expect(after).toEqual(before);
          expect(after[target]).toBe(source);
          expect(result.recording.originalSource).toBe(source);
          // Every Position handed to the runner is in-memory only; nothing was written for it.
          expect(fake.callCount).toBeGreaterThan(0);
        },
      ),
      { numRuns: 100 },
    );
  }, 300_000);
});
