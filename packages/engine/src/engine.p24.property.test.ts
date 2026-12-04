import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { FakeTestRunner } from "../test-utils/index.js";
import { Engine } from "./engine.js";
import type { TestRunner } from "./test-runner.js";
import type { Position, TestOutcome } from "./types.js";

// Feature: refactor-fish, Property 24: Accepted-moves-pass invariant
// **Validates: Requirements 10.9, 24.4**

const SOURCES = [
  `export function area(w: number, h: number): number {
  const result = w * h;
  return result;
}
`,
  `export function total(items: number[]): number {
  let sum = 0;
  for (const i of items) {
    const doubled = i * 2;
    sum += doubled;
  }
  return sum;
}
`,
  `export function grade(score: number): string {
  if (score > 90) {
    return "A";
  } else {
    if (score > 80) {
      return "B";
    }
    return "C";
  }
}
`,
  `export function greet(name: string): string {
  const prefix = "Hello, ";
  const greeting = prefix + name;
  return greeting;
}
`,
];

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0;
  return h;
}

describe("Property 24: Accepted-moves-pass invariant", () => {
  it("every Position in every returned Line passed the Relevant_Test_File", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "rf-p24-"));
    try {
      await fc.assert(
        fc.asyncProperty(
          fc.constantFrom(...SOURCES),
          fc.integer({ min: 0, max: 100 }), // failure percentage
          fc.integer({ min: 0, max: 1_000_000 }), // salt
          fc.constantFrom(3 as const, 4 as const),
          async (source, failPct, salt, depth) => {
            const target = path.join(dir, "target.ts");
            await writeFile(target, source, "utf8");

            const passedSources = new Set<string>();
            const failedSources = new Set<string>();
            const runner = new FakeTestRunner({
              resolve: (position: Position): TestOutcome => {
                const fails = hash(`${salt}:${position.sourceText}`) % 100 < failPct;
                if (fails) {
                  failedSources.add(position.sourceText);
                  return { kind: "failed", failures: [{ testName: "t", message: "boom" }] } as TestOutcome;
                }
                passedSources.add(position.sourceText);
                return { kind: "passed" };
              },
            });

            const engine = new Engine({
              projectRoot: dir,
              createTestRunner: () => runner as unknown as TestRunner,
            });
            const { recording } = await engine.analyze({
              targetFilePath: target,
              searchDepth: depth,
              preflight: {
                status: "ok",
                relevantTestFile: "target.test.ts",
                coverage: { percent: 100, unknown: false, belowThreshold: false },
              },
            });

            const lines = [recording.bestLine, ...recording.allLines.map((l) => l.moves)];
            for (const moves of lines) {
              for (const m of moves) {
                expect(failedSources.has(m.sourceAfter)).toBe(false);
                expect(passedSources.has(m.sourceAfter)).toBe(true);
              }
            }
          },
        ),
        { numRuns: 25 },
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 120_000);
});
