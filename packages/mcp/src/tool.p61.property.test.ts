import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import fc from "fast-check";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { findBestRefactoringLine, validatePath, type AnalyzingEngine } from "./tool.js";

let dir: string;
beforeAll(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), "rf-p61-"));
  writeFileSync(path.join(dir, "ok.js"), "x");
  writeFileSync(path.join(dir, "ok.txt"), "x");
  mkdirSync(path.join(dir, "folder.ts"));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const name = fc.stringMatching(/^[a-z]{1,10}$/);

describe("MCP invalid-path rejection", () => {
  // Feature: refactor-fish, Property 61: MCP invalid-path rejection
  // **Validates: Requirements 25.5**
  it("Property 61: MCP invalid-path rejection", async () => {
    const invalidPath = fc.oneof(
      fc.constant(""),
      name.map((n) => path.join(dir, `${n}-missing.ts`)), // nonexistent
      name.map((n) => path.join(dir, `${n}-missing.tsx`)),
      fc.constantFrom("ok.js", "ok.txt").map((f) => path.join(dir, f)), // wrong extension
      name.map((n) => path.join(dir, `${n}.py`)),
      fc.constant(path.join(dir, "folder.ts")), // not a file
      fc.constant(dir),
    );
    await fc.assert(
      fc.asyncProperty(invalidPath, async (p) => {
        let constructed = 0;
        let analyzed = 0;
        const fake: AnalyzingEngine = {
          async analyze() {
            analyzed++;
            throw new Error("should not be called");
          },
        };
        const result = await findBestRefactoringLine(p, () => {
          constructed++;
          return fake;
        });
        expect(constructed).toBe(0);
        expect(analyzed).toBe(0);
        expect(result.ok).toBe(false);
        if (result.ok) return;
        if (p !== "") expect(result.error).toContain(p);
        expect(result.error).toMatch(/missing or empty|extension|does not exist|not a file/);
        expect(validatePath(p)).toBe(result.error);
      }),
      { numRuns: 100 },
    );
  });

  it("rejects non-string input without starting the Engine", async () => {
    let constructed = 0;
    for (const input of [undefined, null, 5, {}]) {
      const r = await findBestRefactoringLine(input, () => {
        constructed++;
        return { analyze: async () => ({ recording: {} as never }) };
      });
      expect(r.ok).toBe(false);
    }
    expect(constructed).toBe(0);
  });
});
