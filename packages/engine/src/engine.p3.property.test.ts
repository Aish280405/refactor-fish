import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import fc from "fast-check";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FakeTestRunner } from "../test-utils/index.js";
import { Engine, formatPreflightMessage, formatTestsFailedMessage } from "./engine.js";
import type { TestRunner } from "./test-runner.js";
import type { TestFailure } from "./types.js";

// Feature: refactor-fish, Property 3: Failing-test reporting fidelity
// **Validates: Requirements 2.5, 2.6**

let root: string;
let target: string;

beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), "rf-p3-"));
  target = path.join(root, "target.ts");
  await writeFile(path.join(root, "package.json"), "{}");
  await writeFile(target, "export function f() {\n  return 1;\n}\n");
  await writeFile(
    path.join(root, "target.test.ts"),
    'import { f } from "./target.js";\nconsole.log(f());\n',
  );
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

// Single-line names (the shared formatter prints one name per line).
const testNameArb = fc
  .string({ minLength: 1, maxLength: 30 })
  .filter((s) => !/[\r\n\u2028\u2029\u0085\u000b\u000c]/.test(s));

const failuresArb: fc.Arbitrary<TestFailure[]> = fc.array(
  fc.record({
    testName: testNameArb,
    message: fc.option(fc.string({ maxLength: 30 }), { nil: undefined }),
  }),
  { minLength: 1, maxLength: 8 },
);

/** Names a user would read from the shared message (used verbatim by the CLI and Web UI). */
function displayedNames(message: string): string[] {
  const lines = message.split("\n").slice(1);
  return lines.map((l) => {
    expect(l.startsWith("  - ")).toBe(true);
    return l.slice(4);
  });
}

describe("Property 3: Failing-test reporting fidelity", () => {
  it("displays exactly the test names the Test_Runner reported as failed", async () => {
    await fc.assert(
      fc.asyncProperty(failuresArb, async (failures) => {
        const runner = new FakeTestRunner({ defaultOutcome: { kind: "failed", failures } });
        const engine = new Engine({
          projectRoot: root,
          createTestRunner: () => runner as unknown as TestRunner,
        });

        const result = await engine.runPreflight(target);
        expect(result.status).toBe("tests-failed");

        const reported = new Set(failures.map((f) => f.testName));

        // Structured result carries the reported failures unchanged.
        expect(new Set((result.failingTests ?? []).map((f) => f.testName))).toEqual(reported);

        // The shared message (CLI and Web UI) lists exactly those names.
        for (const message of [
          result.message,
          formatPreflightMessage(result),
          formatTestsFailedMessage(failures),
        ]) {
          expect(message).toBeTruthy();
          const shown = displayedNames(message as string);
          expect(new Set(shown)).toEqual(reported);
          expect(shown).toHaveLength(failures.length);
        }
      }),
      { numRuns: 100 },
    );
  });

  it("original Position is the only one run", async () => {
    const runner = new FakeTestRunner({
      defaultOutcome: { kind: "failed", failures: [{ testName: "a" }] },
    });
    const engine = new Engine({ projectRoot: root, createTestRunner: () => runner as unknown as TestRunner });
    await engine.runPreflight(target);
    expect(runner.callCount).toBe(1);
  });
});
