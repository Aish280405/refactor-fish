import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { computeCoverageFromRaw, coverageMessage } from "./coverage.js";
import type { CoverageInfo } from "./recording.js";
import { findRelevantTestFile, VitestTestRunner } from "./test-runner.js";
import type { TestRunner } from "./test-runner.js";
import type { TestFailure } from "./types.js";

export type PreflightStatus = "no-tests" | "tests-failed" | "tests-unrunnable" | "ok";

export interface PreflightResult {
  status: PreflightStatus;
  relevantTestFile?: string;
  failingTests?: TestFailure[];
  /** Present only when status is "ok". */
  coverage?: CoverageInfo;
  /** Shared message for the CLI and Web UI; null when nothing should be shown. */
  message?: string | null;
  /** Coverage warning / unknown text (status "ok" only); null when coverage is adequate. */
  coverageMessage?: string | null;
}

export interface EngineOptions {
  /** Project root; defaults to the nearest ancestor of the target containing package.json. */
  projectRoot?: string;
  /** Injectable runner factory (used by tests). */
  createTestRunner?: (opts: { projectRoot: string; targetFilePath: string }) => TestRunner;
}

export const NO_TESTS_MESSAGE =
  "Refactor-fish needs tests: no test file importing this file was found. Add tests and try again.";
export const TESTS_UNRUNNABLE_MESSAGE = "The tests could not be run";

/** Shared formatter: failing original tests (Requirements 2.5, 2.6). */
export function formatTestsFailedMessage(failures: readonly TestFailure[]): string {
  const lines = failures.map((f) => `  - ${f.testName}`);
  return `The original code fails its tests. Failing tests:\n${lines.join("\n")}`;
}

/** Shared formatter: unrunnable tests (Requirement 2.7). */
export function formatTestsUnrunnableMessage(detail?: string): string {
  return detail ? `${TESTS_UNRUNNABLE_MESSAGE}: ${detail}` : `${TESTS_UNRUNNABLE_MESSAGE}.`;
}

/** Returns the user-facing message for a preflight result, or null when none applies. */
export function formatPreflightMessage(result: PreflightResult): string | null {
  switch (result.status) {
    case "no-tests":
      return NO_TESTS_MESSAGE;
    case "tests-failed":
      return formatTestsFailedMessage(result.failingTests ?? []);
    case "tests-unrunnable":
      return result.message ?? formatTestsUnrunnableMessage();
    case "ok":
      return result.coverageMessage ?? null;
  }
}

function findProjectRoot(targetFilePath: string): string {
  let dir = path.dirname(path.resolve(targetFilePath));
  for (;;) {
    if (existsSync(path.join(dir, "package.json"))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return path.dirname(path.resolve(targetFilePath));
    dir = parent;
  }
}

export class Engine {
  constructor(private readonly options: EngineOptions = {}) {}

  /**
   * Pre-flight: locate the Relevant_Test_File, run it on the original Position
   * with coverage, and classify the outcome. Never starts a Search and never
   * writes to the Target_File. Coverage warnings do not require confirmation:
   * callers continue to Search whenever status is "ok" (Requirement 3.6).
   */
  async runPreflight(targetFilePath: string): Promise<PreflightResult> {
    const target = path.resolve(targetFilePath);
    const projectRoot = this.options.projectRoot
      ? path.resolve(this.options.projectRoot)
      : findProjectRoot(target);

    const relevantTestFile = await findRelevantTestFile(target, projectRoot);
    if (!relevantTestFile) {
      return { status: "no-tests", message: NO_TESTS_MESSAGE };
    }

    const sourceText = await readFile(target, "utf8");
    const runner = (this.options.createTestRunner ?? ((o) => new VitestTestRunner(o)))({
      projectRoot,
      targetFilePath: target,
    });
    const { outcome, coverage: raw } = await runner.runWithCoverage(
      { sourceText, filePath: path.relative(projectRoot, target) },
      relevantTestFile,
    );

    switch (outcome.kind) {
      case "failed": {
        const result: PreflightResult = {
          status: "tests-failed",
          relevantTestFile,
          failingTests: outcome.failures,
        };
        result.message = formatTestsFailedMessage(outcome.failures);
        return result;
      }
      case "error":
        return {
          status: "tests-unrunnable",
          relevantTestFile,
          message: formatTestsUnrunnableMessage(outcome.message),
        };
      case "timeout":
        return {
          status: "tests-unrunnable",
          relevantTestFile,
          message: formatTestsUnrunnableMessage("the test run timed out"),
        };
      case "passed": {
        const coverage = computeCoverageFromRaw(raw);
        const covMsg = coverageMessage(coverage);
        return {
          status: "ok",
          relevantTestFile,
          coverage,
          coverageMessage: covMsg,
          message: covMsg,
        };
      }
    }
  }
}
