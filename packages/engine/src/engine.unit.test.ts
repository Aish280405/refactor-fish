import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Engine, NO_TESTS_MESSAGE, PreflightNotOkError } from "./engine.js";
import type { CoverageRunResult, TestRunner } from "./test-runner.js";
import type { TestOutcome } from "./types.js";

// Unit tests for preflight classification and Recording completeness.
// Validates: Requirements 2.2, 2.5, 2.7, 11.5, 16.1

const SOURCE = "export function f(x: number) {\n  const unused = 1;\n  return x;\n}\n";
const TEST_SRC = 'import { f } from "./target";\nimport { it } from "vitest";\nit("f", () => f(1));\n';

let dir: string;
let target: string;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "engine-unit-"));
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, "package.json"), "{}");
  target = path.join(dir, "target.ts");
  await writeFile(target, SOURCE);
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

function fakeRunner(preflightOutcome: TestOutcome, counter?: { run: number }): TestRunner {
  return {
    async run(): Promise<TestOutcome> {
      if (counter) counter.run++;
      return { kind: "passed" };
    },
    async runWithCoverage(): Promise<CoverageRunResult> {
      return {
        outcome: preflightOutcome,
        coverage: { executedStatements: 9, totalStatements: 10 },
      };
    },
  };
}

function engineWith(outcome: TestOutcome, counter?: { run: number }): Engine {
  return new Engine({ projectRoot: dir, createTestRunner: () => fakeRunner(outcome, counter) });
}

async function addTest(): Promise<void> {
  await writeFile(path.join(dir, "target.test.ts"), TEST_SRC);
}

describe("Engine.runPreflight", () => {
  it("reports no-tests when no test file imports the target", async () => {
    const result = await engineWith({ kind: "passed" }).runPreflight(target);
    expect(result.status).toBe("no-tests");
    expect(result.message).toBe(NO_TESTS_MESSAGE);
  });

  it("reports tests-failed with the failing test names", async () => {
    await addTest();
    const result = await engineWith({
      kind: "failed",
      failures: [{ testName: "f works", message: "boom" }],
    }).runPreflight(target);
    expect(result.status).toBe("tests-failed");
    expect(result.failingTests).toEqual([{ testName: "f works", message: "boom" }]);
    expect(result.message).toContain("f works");
  });

  it("reports tests-unrunnable on runner error and on timeout", async () => {
    await addTest();
    const err = await engineWith({ kind: "error", message: "bad config" }).runPreflight(target);
    expect(err.status).toBe("tests-unrunnable");
    expect(err.message).toContain("bad config");
    const timeout = await engineWith({ kind: "timeout" }).runPreflight(target);
    expect(timeout.status).toBe("tests-unrunnable");
  });

  it("analyze refuses to run when preflight is not ok", async () => {
    await expect(
      engineWith({ kind: "passed" }).analyze({ targetFilePath: target, searchDepth: 3 }),
    ).rejects.toBeInstanceOf(PreflightNotOkError);
  });
});

describe("Engine.analyze", () => {
  it("produces a Recording containing every Requirement 16.1 field", async () => {
    await addTest();
    const { recording } = await engineWith({ kind: "passed" }).analyze({
      targetFilePath: target,
      searchDepth: 3,
    });
    expect(recording.formatVersion).toBe(1);
    expect(recording.targetFileName).toBe("target.ts");
    expect(recording.originalSource).toBe(SOURCE);
    expect(Object.keys(recording.originalMetrics).sort()).toEqual([
      "cyclomaticComplexity",
      "duplicatedCode",
      "functionLength",
      "maxNestingDepth",
      "unusedCode",
    ]);
    expect(typeof recording.originalScore).toBe("number");
    expect(recording.searchSettings).toEqual({ searchDepth: 3, beamWidth: 3, llmEnabled: false });
    expect(recording.coverage.percent).toBe(90);
    expect(Array.isArray(recording.allLines)).toBe(true);
    expect(recording.allLines.length).toBeGreaterThan(0);
    expect(recording.bestLine.length).toBeGreaterThan(0);
    expect(Array.isArray(recording.blunders)).toBe(true);
    expect(recording.progressEvents.length).toBeGreaterThan(0);
    const move = recording.bestLine[0];
    for (const key of [
      "index", "kind", "displayName", "description", "annotation", "sourceBefore",
      "sourceAfter", "metricsBefore", "metricsAfter", "scoreBefore", "scoreAfter",
    ]) {
      expect(move).toHaveProperty(key);
    }
  });

  it("gives each Engine an independent Test_Cache", async () => {
    await addTest();
    const a = { run: 0 };
    const b = { run: 0 };
    await engineWith({ kind: "passed" }, a).analyze({ targetFilePath: target, searchDepth: 3 });
    await engineWith({ kind: "passed" }, b).analyze({ targetFilePath: target, searchDepth: 3 });
    expect(a.run).toBeGreaterThan(0);
    expect(b.run).toBe(a.run);
  });
});
